/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { afterEach, expect, it, jest } from "@jest/globals";
import { BatchWriteCommand, DynamoDBDocumentClient } from "../../../../tweeter-server/node_modules/@aws-sdk/lib-dynamodb";
import type { FeedDAO } from "../../../../tweeter-server/src/model/dao/FeedDAO";
import { DynamoFeedDAO } from "../../../../tweeter-server/src/model/dao/dynamodb/DynamoFeedDAO";
import { statusKey } from "../../../../tweeter-server/src/model/dao/dynamodb/DynamoStatusStore";
import { parseFeedUpdateMessage } from "../../../../tweeter-server/src/model/queue/StatusMessages";
import { FeedUpdateWorker } from "../../../../tweeter-server/src/model/worker/FeedUpdateWorker";

const job = parseFeedUpdateMessage(JSON.stringify({ version: 1, status: {
  post: "Saved post with original spacing  ", timestamp: 1796256000001,
  user: { alias: "@saved-author", firstName: "Saved", lastName: "Profile", imageUrl: "saved.png" },
}, recipientAliases: Array.from({ length: 100 }, (_, i) => `@reader-${i}`) }));

function setupDynamo() {
  const send = jest.spyOn(DynamoDBDocumentClient.prototype, "send")
    .mockImplementation(async () => ({}));
  const worker = new FeedUpdateWorker(new DynamoFeedDAO("feeds"));
  const batches = () => send.mock.calls.map(([command]) => {
    expect(command).toBeInstanceOf(BatchWriteCommand);
    const requests = (command.input as BatchWriteCommand["input"]).RequestItems!;
    expect(Object.keys(requests)).toEqual(["feeds"]);
    expect(requests.feeds.length).toBeLessThanOrEqual(25);
    return requests.feeds;
  });
  return { send, worker, batches };
}

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

it("passes the same saved status and all 100 recipients to one database-independent DAO call", async () => {
  const addToFeeds = jest.fn<FeedDAO["addToFeeds"]>().mockResolvedValue(undefined);
  const before = JSON.stringify(job);
  await new FeedUpdateWorker({ addToFeeds }).process(job);
  expect(addToFeeds).toHaveBeenCalledTimes(1);
  expect(addToFeeds.mock.calls[0][0]).toBe(job.recipientAliases);
  expect(addToFeeds.mock.calls[0][1]).toBe(job.status);
  expect(JSON.stringify(job)).toBe(before);
});

it("awaits the DAO and propagates its failure without worker retries", async () => {
  let rejectWrite!: (reason: Error) => void;
  const addToFeeds = jest.fn<FeedDAO["addToFeeds"]>().mockImplementation(
    () => new Promise<void>((_resolve, reject) => { rejectWrite = reject; }),
  );
  let finished = false;
  const failure = new Error("write failed");
  const pending = new FeedUpdateWorker({ addToFeeds }).process(job)
    .finally(() => { finished = true; });
  const rejected = expect(pending).rejects.toBe(failure);
  await new Promise(resolve => setImmediate(resolve));
  expect(finished).toBe(false);
  rejectWrite(failure);
  await rejected;
  expect(addToFeeds).toHaveBeenCalledTimes(1);
});

it("uses the DAO's four <=25-write batches for 100 recipients and awaits the final write", async () => {
  const { send, worker, batches } = setupDynamo();
  let finishLast!: () => void;
  send.mockResolvedValueOnce({} as never).mockResolvedValueOnce({} as never)
    .mockResolvedValueOnce({} as never).mockImplementationOnce(
      () => new Promise(resolve => { finishLast = () => resolve({} as never); }),
    );
  let finished = false;
  const pending = worker.process(job).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  expect(finished).toBe(false);
  expect(batches().map(batch => batch.length)).toEqual([25, 25, 25, 25]);
  const items = batches().flat().map(write => write.PutRequest!.Item!);
  expect(items.map(item => item.owner_alias)).toEqual(job.recipientAliases);
  for (const item of items) {
    expect(item.status).toBe(job.status);
    expect(item.status).toEqual(job.status);
    expect(item.status_key).toBe(statusKey({
      authorAlias: job.status.user.alias, timestamp: job.status.timestamp,
    }));
  }
  finishLast();
  await pending;
  expect(finished).toBe(true);
});

it("waits through unprocessed-write backoff and retries only that subset before the next batch", async () => {
  jest.useFakeTimers();
  const { send, worker, batches } = setupDynamo();
  send.mockImplementationOnce(async command => ({ UnprocessedItems: {
    feeds: [(command.input as BatchWriteCommand["input"]).RequestItems!.feeds[7]],
  } }) as never);
  let finished = false;
  const pending = worker.process(job).then(() => { finished = true; });
  await Promise.resolve();
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(1);
  expect(finished).toBe(false);
  await jest.runAllTimersAsync();
  await pending;
  const writes = batches();
  expect(writes.map(batch => batch.length)).toEqual([25, 1, 25, 25, 25]);
  expect(writes[1]).toEqual([writes[0][7]]);
});

it("propagates exhausted DAO retries and does not attempt later batches", async () => {
  jest.useFakeTimers();
  const { send, worker, batches } = setupDynamo();
  send.mockImplementation(async command => ({ UnprocessedItems: {
    feeds: (command.input as BatchWriteCommand["input"]).RequestItems!.feeds,
  } }) as never);
  const rejected = expect(worker.process(job)).rejects.toThrow("Feed delivery incomplete");
  await jest.runAllTimersAsync();
  await rejected;
  expect(send).toHaveBeenCalledTimes(7);
  for (const batch of batches()) expect(batch).toEqual(batches()[0]);
});

it("stops on a partial failure; replay overwrites the same feed keys without duplicate rows", async () => {
  const { send, worker, batches } = setupDynamo();
  const rows = new Map<string, unknown>();
  const failure = new Error("ambiguous write failure");
  let calls = 0;
  send.mockImplementation(async command => {
    const writes = (command.input as BatchWriteCommand["input"]).RequestItems!.feeds;
    // Model an ambiguous failure after writes were accepted, not a transaction.
    for (const write of writes) {
      const item = write.PutRequest!.Item!;
      rows.set(JSON.stringify([item.owner_alias, item.status_key]), item.status);
    }
    if (++calls === 2) throw failure;
    return {} as never;
  });
  await expect(worker.process(job)).rejects.toBe(failure);
  expect(send).toHaveBeenCalledTimes(2);
  expect(rows.size).toBe(50);
  const original = batches();
  // A queue retry reparses the original saved record, not a new HTTP post.
  const replay = parseFeedUpdateMessage(JSON.stringify(job));
  await worker.process(replay);
  expect(batches().slice(2, 4)).toEqual(original);
  expect(rows.size).toBe(100);
  for (const saved of rows.values()) expect(saved).toEqual(job.status);
  await worker.process(replay);
  expect(rows.size).toBe(100);
});

it("reuses DAO deduplication for repeated recipients in a validated job", async () => {
  const { worker, batches } = setupDynamo();
  await worker.process(parseFeedUpdateMessage(JSON.stringify({
    ...job, recipientAliases: ["@reader", "@reader"],
  })));
  expect(batches().map(batch => batch.length)).toEqual([1]);
});
