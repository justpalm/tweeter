/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { afterEach, expect, it, jest } from "@jest/globals";
import { BatchWriteCommand, DynamoDBDocumentClient } from "../../../../tweeter-server/node_modules/@aws-sdk/lib-dynamodb";
import { DynamoFeedDAO } from "../../../../tweeter-server/src/model/dao/dynamodb/DynamoFeedDAO";
import { estimateDynamoItemBytes } from "../../../../tweeter-server/src/model/dao/dynamodb/DynamoItemSize";
import { statusItem } from "../../../../tweeter-server/src/model/dao/dynamodb/DynamoStatusStore";
import { AWSDAOFactory } from "../../../../tweeter-server/src/model/dao/factory/AWSDAOFactory";
import { assertFeedStatusBudget } from "../../../../tweeter-server/src/model/dao/dynamodb/DynamoFeedBudget";

const status = { post: "Hello", timestamp: 1796256000001,
  user: { alias: "@author", firstName: "A", lastName: "Student", imageUrl: "photo.png" } };
const originalRate = process.env.FEED_WRITE_WCU_PER_SECOND;
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  if (originalRate === undefined) delete process.env.FEED_WRITE_WCU_PER_SECOND;
  else process.env.FEED_WRITE_WCU_PER_SECOND = originalRate;
});

it("counts UTF-8 names/values, nested-map overhead and a conservative number size, not JSON bytes", () => {
  expect(estimateDynamoItemBytes({ label: "😀", nested: { n: 1, s: "é" } }))
    .toBe(5 + 4 + 6 + 3 + 2 + 1 + 21 + 1 + 2);
  expect(estimateDynamoItemBytes({ data: [true, null, Buffer.from([1, 2])] })).toBe(4 + 3 + 3 + 1 + 1 + 2);
  expect(() => estimateDynamoItemBytes({ unsupported: undefined })).toThrow("Unsupported");
});

it("accepts exactly the conservative 1024-byte budget and rejects one byte over, including recipient space", () => {
  const overhead = estimateDynamoItemBytes(statusItem("x".repeat(64), { ...status, post: "" }));
  const boundary = { ...status, post: "x".repeat(1024 - overhead) };
  expect(() => assertFeedStatusBudget(boundary, 64)).not.toThrow();
  expect(() => assertFeedStatusBudget({ ...boundary, post: boundary.post + "x" }, 64)).toThrow("Post is too large");
  expect(() => assertFeedStatusBudget({ ...boundary, user: { ...status.user, imageUrl: status.user.imageUrl + "x" } }, 64))
    .toThrow("author information");
});

it("budgets multi-byte text and long author keys without trimming or changing the status", () => {
  const emoji = { ...status, post: "😀".repeat(200) };
  const original = JSON.stringify(emoji);
  expect(() => assertFeedStatusBudget(emoji, 64)).toThrow("Post is too large");
  expect(JSON.stringify(emoji)).toBe(original);
  expect(() => assertFeedStatusBudget({ ...status, user: { ...status.user, alias: "a".repeat(700) } }, 64))
    .toThrow("Post is too large");
});

it("prepays all four 25-item batches and a replay rather than granting an initial burst", async () => {
  jest.useFakeTimers();
  const send = jest.spyOn(DynamoDBDocumentClient.prototype, "send").mockResolvedValue({} as never);
  const dao = new DynamoFeedDAO("feeds", undefined, 48);
  const aliases = Array.from({ length: 100 }, (_, i) => `@reader-${i}`);
  const result = dao.addToFeeds(aliases, status);
  expect(send).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(520);
  expect(send).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(1);
  await jest.runAllTimersAsync();
  await result;
  expect(send).toHaveBeenCalledTimes(4);
  // Idle time in a warm environment must not prepay a replay's first send.
  await jest.advanceTimersByTimeAsync(60_000);
  const replay = dao.addToFeeds(aliases, status);
  await jest.advanceTimersByTimeAsync(520);
  expect(send).toHaveBeenCalledTimes(4);
  await jest.runAllTimersAsync();
  await replay;
  expect(send).toHaveBeenCalledTimes(8);
});

it("rounds each item's cost separately and credits backoff toward a retry subset's cost", async () => {
  jest.useFakeTimers();
  const large = { ...status, post: "x".repeat(1100) };
  expect(Math.ceil(estimateDynamoItemBytes(statusItem("@reader", large)) / 1024)).toBe(2);
  const remaining = { PutRequest: { Item: statusItem("@reader", large) } };
  const send = jest.spyOn(DynamoDBDocumentClient.prototype, "send")
    .mockResolvedValueOnce({ UnprocessedItems: { feeds: [remaining] } } as never)
    .mockResolvedValue({} as never);
  jest.spyOn(Math, "random").mockReturnValue(0);
  const result = new DynamoFeedDAO("feeds", undefined, 48).addToFeeds(["@reader", "@reader"], large);
  await jest.advanceTimersByTimeAsync(41);
  expect(send).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(99);
  expect(send).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  await result;
  expect(send).toHaveBeenCalledTimes(2);
  expect((send.mock.calls[1][0] as BatchWriteCommand).input.RequestItems!.feeds).toEqual([remaining]);
});

it("overlaps request latency with pacing while awaiting every write", async () => {
  jest.useFakeTimers();
  const sentAt: number[] = [];
  jest.spyOn(DynamoDBDocumentClient.prototype, "send").mockImplementation(async () => {
    sentAt.push(performance.now());
    await new Promise(resolve => setTimeout(resolve, 200));
    return {} as never;
  });
  const result = new DynamoFeedDAO("feeds", undefined, 48)
    .addToFeeds(Array.from({ length: 100 }, (_, i) => `@reader-${i}`), status);
  let finished = false;
  void result.then(() => { finished = true; });
  await jest.advanceTimersByTimeAsync(2084);
  expect(sentAt).toEqual([521, 1042, 1563, 2084]);
  expect(finished).toBe(false);
  await jest.advanceTimersByTimeAsync(200);
  await result;
  expect(finished).toBe(true);
  // Old additive pacing needed 4 * (521 + 200) = 2884 ms, not 2284 ms.
  expect(performance.now()).toBe(2284);
});

it("does not accumulate catch-up credit after a slow request", async () => {
  jest.useFakeTimers();
  const sentAt: number[] = [];
  jest.spyOn(DynamoDBDocumentClient.prototype, "send").mockImplementation(async () => {
    sentAt.push(performance.now());
    await new Promise(resolve => setTimeout(resolve, sentAt.length === 1 ? 1500 : 10));
    return {} as never;
  });
  const result = new DynamoFeedDAO("feeds", undefined, 48)
    .addToFeeds(Array.from({ length: 100 }, (_, i) => `@reader-${i}`), status);
  await jest.runAllTimersAsync();
  await result;
  expect(sentAt).toEqual([521, 2021, 2542, 3063]);
});

it("still paces a multi-WCU retry when backoff alone does not cover its cost", async () => {
  jest.useFakeTimers();
  jest.spyOn(Math, "random").mockReturnValue(0);
  const large = { ...status, post: "x".repeat(1100) };
  const sentAt: number[] = [];
  jest.spyOn(DynamoDBDocumentClient.prototype, "send").mockImplementation(async command => {
    sentAt.push(performance.now());
    const pending = (command as BatchWriteCommand).input.RequestItems!.feeds;
    return (sentAt.length === 1 ? { UnprocessedItems: { feeds: pending } } : {}) as never;
  });
  const result = new DynamoFeedDAO("feeds", undefined, 48)
    .addToFeeds(Array.from({ length: 25 }, (_, i) => `@reader-${i}`), large);
  await jest.runAllTimersAsync();
  await result;
  expect(sentAt).toEqual([1042, 2084]);
});

it.each([0, -1, 51, NaN, Infinity])("rejects an unsafe per-worker rate %s", rate => {
  expect(() => new DynamoFeedDAO("feeds", undefined, rate)).toThrow("Feed write rate");
});

it("reads optional pacing configuration lazily and does not cache invalid configuration", () => {
  const factory = new AWSDAOFactory(undefined, undefined, undefined, undefined, undefined, undefined, undefined, "feeds");
  process.env.FEED_WRITE_WCU_PER_SECOND = "invalid";
  expect(() => factory.getFeedDAO()).toThrow("FEED_WRITE_WCU_PER_SECOND");
  process.env.FEED_WRITE_WCU_PER_SECOND = "48";
  const dao = factory.getFeedDAO();
  expect(factory.getFeedDAO()).toBe(dao);
});
