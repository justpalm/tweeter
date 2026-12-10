/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { afterEach, beforeEach, expect, it, jest } from "@jest/globals";
import type { FollowDAO } from "../../../../tweeter-server/src/model/dao/FollowDAO";
import type { FeedDAO } from "../../../../tweeter-server/src/model/dao/FeedDAO";
import type { FeedUpdateQueue } from "../../../../tweeter-server/src/model/queue/MessageQueue";
import type { PostMessage } from "../../../../tweeter-server/src/model/queue/StatusMessages";

const savedEnvironment = { ...process.env };
const post: PostMessage = { version: 1, status: {
  post: "Saved post  ", timestamp: 1796256000001,
  user: { alias: "@author", firstName: "Saved", lastName: "Profile", imageUrl: "saved.png" },
} };
const job = { ...post, recipientAliases: ["@reader"] };
const event = (message = post) => ({ Records: [{ messageId: "record-id", body: JSON.stringify(message) }] });

beforeEach(() => {
  jest.resetModules();
  process.env = { ...savedEnvironment, FOLLOW_TABLE_NAME: "follows", USER_TABLE_NAME: "users",
    FOLLOW_INDEX_NAME: "reverse-index", FEED_TABLE_NAME: "feeds",
    FEED_UPDATE_QUEUE_URL: "https://sqs.us-east-2.amazonaws.com/123456789012/feed-updates" };
  // No unrelated production configuration should be needed by these workers.
  delete process.env.AUTH_TOKEN_TABLE_NAME;
  delete process.env.STORY_TABLE_NAME;
  delete process.env.PROFILE_IMAGE_BUCKET_NAME;
  delete process.env.FEED_WRITE_WCU_PER_SECOND;
});
afterEach(() => { process.env = { ...savedEnvironment }; });

function setup() {
  // Mock transport/storage constructors, retaining real AWSDAOFactory validation,
  // real workers, real parsers, and the exported production entrypoints.
  const getFollowers = jest.fn<FollowDAO["getFollowers"]>()
    .mockResolvedValue({ aliases: ["@reader"], hasMore: false });
  const addToFeeds = jest.fn<FeedDAO["addToFeeds"]>().mockResolvedValue(undefined);
  const send = jest.fn<FeedUpdateQueue["send"]>().mockResolvedValue(undefined);
  const followDAO = jest.fn(() => ({ getFollowers }));
  const feedDAO = jest.fn(() => ({ addToFeeds }));
  const queue = jest.fn(() => ({ send }));
  jest.doMock("../../../../tweeter-server/src/model/dao/dynamodb/DynamoFollowDAO", () => ({ DynamoFollowDAO: followDAO }));
  jest.doMock("../../../../tweeter-server/src/model/dao/dynamodb/DynamoFeedDAO", () => ({ DynamoFeedDAO: feedDAO }));
  jest.doMock("../../../../tweeter-server/src/model/queue/sqs/SQSMessageQueue", () => ({ SQSMessageQueue: queue }));
  const follower: typeof import("../../../../tweeter-server/src/lambda/queue/production/FollowerWorkerLambda") =
    require("../../../../tweeter-server/src/lambda/queue/production/FollowerWorkerLambda");
  const feed: typeof import("../../../../tweeter-server/src/lambda/queue/production/FeedUpdateWorkerLambda") =
    require("../../../../tweeter-server/src/lambda/queue/production/FeedUpdateWorkerLambda");
  return { follower: follower.handler, feed: feed.handler, followDAO, feedDAO, queue, getFollowers, addToFeeds, send };
}

it("lazily wires the follower DAO and destination queue from configuration, reusing them on warm invocations", async () => {
  const { follower, followDAO, feedDAO, queue, getFollowers, send } = setup();
  expect(followDAO).not.toHaveBeenCalled();
  expect(queue).not.toHaveBeenCalled();
  expect(await follower(event())).toEqual({ batchItemFailures: [] });
  expect(followDAO.mock.calls).toEqual([["follows", "users", "reverse-index"]]);
  expect(queue.mock.calls).toEqual([[process.env.FEED_UPDATE_QUEUE_URL, undefined, "feed-writes"]]);
  expect(getFollowers).toHaveBeenCalledWith("@author", 100, null);
  expect(send).toHaveBeenCalledWith(job);
  await follower(event());
  expect(followDAO).toHaveBeenCalledTimes(1);
  expect(queue).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(2);
  expect(feedDAO).not.toHaveBeenCalled();
});

it("wires only the feed DAO and reuses it without requiring follower or queue configuration", async () => {
  delete process.env.FOLLOW_TABLE_NAME;
  delete process.env.USER_TABLE_NAME;
  delete process.env.FOLLOW_INDEX_NAME;
  delete process.env.FEED_UPDATE_QUEUE_URL;
  const { feed, feedDAO, followDAO, queue, addToFeeds } = setup();
  expect(feedDAO).not.toHaveBeenCalled();
  expect(await feed(event(job))).toEqual({ batchItemFailures: [] });
  expect(feedDAO.mock.calls).toEqual([["feeds"]]);
  expect(addToFeeds).toHaveBeenCalledWith(job.recipientAliases, post.status);
  await feed(event(job));
  expect(feedDAO).toHaveBeenCalledTimes(1);
  expect(addToFeeds).toHaveBeenCalledTimes(2);
  expect(followDAO).not.toHaveBeenCalled();
  expect(queue).not.toHaveBeenCalled();
});

it("passes the production per-worker WCU budget to the concrete feed DAO", async () => {
  process.env.FEED_WRITE_WCU_PER_SECOND = "100";
  const { feed, feedDAO } = setup();
  expect(await feed(event(job))).toEqual({ batchItemFailures: [] });
  expect(feedDAO.mock.calls).toEqual([["feeds", undefined, 100]]);
});

it.each(["", "invalid", "0", "101"])("rejects invalid production write rate %s before processing", async value => {
  process.env.FEED_WRITE_WCU_PER_SECOND = value;
  const { feed, feedDAO, addToFeeds } = setup();
  await expect(feed(event(job))).rejects.toThrow("FEED_WRITE_WCU_PER_SECOND");
  expect(feedDAO).not.toHaveBeenCalled();
  expect(addToFeeds).not.toHaveBeenCalled();
});

for (const name of ["FOLLOW_TABLE_NAME", "USER_TABLE_NAME", "FOLLOW_INDEX_NAME", "FEED_UPDATE_QUEUE_URL", "FEED_TABLE_NAME"]) {
  it.each([undefined, "   "])(`rejects missing/blank ${name} before processing or constructing dependencies: %s`, async value => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    const { follower, feed, followDAO, feedDAO, queue, getFollowers, addToFeeds, send } = setup();
    const handler = name === "FEED_TABLE_NAME" ? feed : follower;
    await expect(handler(event(job))).rejects.toThrow(name);
    expect(followDAO).not.toHaveBeenCalled();
    expect(feedDAO).not.toHaveBeenCalled();
    expect(queue).not.toHaveBeenCalled();
    expect(getFollowers).not.toHaveBeenCalled();
    expect(addToFeeds).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
}

it("does not cache failed initialization and can initialize after configuration is corrected", async () => {
  delete process.env.FEED_UPDATE_QUEUE_URL;
  const { follower, followDAO, queue } = setup();
  await expect(follower(event())).rejects.toThrow("FEED_UPDATE_QUEUE_URL");
  process.env.FEED_UPDATE_QUEUE_URL = "https://example.test/feed-updates";
  expect(await follower(event())).toEqual({ batchItemFailures: [] });
  expect(followDAO).toHaveBeenCalledTimes(1);
  expect(queue.mock.calls).toEqual([[process.env.FEED_UPDATE_QUEUE_URL, undefined, "feed-writes"]]);
});

it("the follower entrypoint awaits queue acceptance and returns record failures without discarding its wiring", async () => {
  const { follower, send, queue } = setup();
  let rejectSend!: (error: Error) => void;
  send.mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectSend = reject; }));
  let finished = false;
  const pending = follower(event()).then(response => { finished = true; return response; });
  await new Promise(resolve => setImmediate(resolve));
  expect(send).toHaveBeenCalledTimes(1);
  expect(finished).toBe(false);
  rejectSend(new Error("acceptance failed"));
  expect(await pending).toEqual({ batchItemFailures: [{ itemIdentifier: "record-id" }] });
  expect(await follower(event())).toEqual({ batchItemFailures: [] });
  expect(queue).toHaveBeenCalledTimes(1);
});

it("the feed entrypoint awaits DAO completion and retains partial-batch behavior for later records", async () => {
  const { feed, addToFeeds } = setup();
  let finish!: () => void;
  addToFeeds.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  let finished = false;
  const pending = feed({ Records: [...event(job).Records, { messageId: "bad-json", body: "{" }] })
    .then(response => { finished = true; return response; });
  await new Promise(resolve => setImmediate(resolve));
  expect(addToFeeds).toHaveBeenCalledTimes(1);
  expect(finished).toBe(false);
  finish();
  expect(await pending).toEqual({ batchItemFailures: [{ itemIdentifier: "bad-json" }] });
});
