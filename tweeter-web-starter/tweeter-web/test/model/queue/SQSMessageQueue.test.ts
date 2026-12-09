/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { afterEach, expect, it, jest } from "@jest/globals";
import { SendMessageCommand, SQSClient } from "../../../../tweeter-server/node_modules/@aws-sdk/client-sqs";
import { SQSMessageQueue } from "../../../../tweeter-server/src/model/queue/sqs/SQSMessageQueue";
import type { FeedUpdateQueue, PostQueue } from "../../../../tweeter-server/src/model/queue/MessageQueue";
import type { FeedUpdateMessage, PostMessage } from "../../../../tweeter-server/src/model/queue/StatusMessages";

const post: PostMessage = { version: 1, status: {
  post: "Hello 👋", timestamp: 1796256000001,
  user: { alias: "@author", firstName: "Ada", lastName: "Lovelace", imageUrl: "" },
} };
const job: FeedUpdateMessage = { ...post, recipientAliases: ["@reader", "@other"] };
const postUrl = "https://sqs.us-east-2.amazonaws.com/123456789012/posts";
const feedUrl = "https://sqs.us-east-2.amazonaws.com/123456789012/feed-updates";

afterEach(() => { jest.restoreAllMocks(); });

it("sends the saved post to its configured queue as JSON and resolves without changing it", async () => {
  const send = jest.spyOn(SQSClient.prototype, "send").mockImplementation(async () => ({ MessageId: "post-id" }));
  const queue: PostQueue = new SQSMessageQueue<PostMessage>(postUrl);
  await expect(queue.send(post)).resolves.toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(expect.any(SendMessageCommand));
  expect(send.mock.calls[0][0].input).toEqual({ QueueUrl: postUrl, MessageBody: JSON.stringify(post) });
});

it("uses the injected client and the second queue for feed jobs, preserving recipients and saved identity", async () => {
  const client = new SQSClient({ region: "us-east-2" });
  const send = jest.spyOn(client, "send").mockImplementation(async () => ({ MessageId: "job-id" }));
  const queue: FeedUpdateQueue = new SQSMessageQueue<FeedUpdateMessage>(feedUrl, client);
  await queue.send(job);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].input).toEqual({ QueueUrl: feedUrl, MessageBody: JSON.stringify(job) });
});

it("keeps the caller pending until SQS confirms acceptance", async () => {
  let accept!: (result: { MessageId: string }) => void;
  jest.spyOn(SQSClient.prototype, "send").mockImplementation(() =>
    new Promise(resolve => { accept = resolve; }));
  const queue = new SQSMessageQueue<PostMessage>(postUrl);
  let finished = false;
  const pending = queue.send(post).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  expect(finished).toBe(false);
  accept({ MessageId: "accepted-id" });
  await pending;
  expect(finished).toBe(true);
});

it.each(["AccessDenied", "TimeoutError"])("propagates %s without an application-level resend", async name => {
  const failure = Object.assign(new Error("send failed"), { name });
  const send = jest.spyOn(SQSClient.prototype, "send").mockImplementation(async () => { throw failure; });
  const queue = new SQSMessageQueue<PostMessage>(postUrl);
  await expect(queue.send(post)).rejects.toBe(failure);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([undefined, "", " "])("rejects an unconfirmed response with message ID %#", async MessageId => {
  const send = jest.spyOn(SQSClient.prototype, "send").mockImplementation(async () => ({ MessageId }));
  await expect(new SQSMessageQueue<PostMessage>(postUrl).send(post))
    .rejects.toThrow("SQS message acceptance could not be confirmed");
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(["", " "])("requires a nonblank queue URL %#", queueUrl => {
  expect(() => new SQSMessageQueue<PostMessage>(queueUrl)).toThrow("SQS queue URL is required");
});

it("does not send a message when JSON serialization fails", async () => {
  const send = jest.spyOn(SQSClient.prototype, "send").mockImplementation(async () => ({ MessageId: "unused" }));
  const circular: { self?: unknown } = {};
  circular.self = circular;
  await expect(new SQSMessageQueue<unknown>(postUrl).send(circular)).rejects.toThrow();
  await expect(new SQSMessageQueue<unknown>(postUrl).send(undefined)).rejects.toThrow("JSON serializable");
  expect(send).not.toHaveBeenCalled();
});
