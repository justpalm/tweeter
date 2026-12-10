/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { describe, expect, it, jest } from "@jest/globals";
import { createFollowerWorkerHandler } from "../../../../tweeter-server/src/lambda/queue/FollowerWorkerLambda";
import { createFeedUpdateWorkerHandler } from "../../../../tweeter-server/src/lambda/queue/FeedUpdateWorkerLambda";
import type { SQSBatchEvent, SQSBatchResponse } from "../../../../tweeter-server/src/lambda/queue/SQSBatchHandler";
import type { PostMessage, FeedUpdateMessage } from "../../../../tweeter-server/src/model/queue/StatusMessages";

const post: PostMessage = { version: 1, status: {
  post: "Saved content with original spacing  ", timestamp: 1796256000001,
  user: { alias: "@author", firstName: "Saved", lastName: "Profile", imageUrl: "saved.png" },
} };
const job: FeedUpdateMessage = { ...post, recipientAliases: ["@one", "@two"] };
const record = (messageId: string, message: unknown) => ({ messageId, body: JSON.stringify(message) });

function boundaryTests<T extends PostMessage>(
  name: string,
  message: T,
  createHandler: (worker: { process(message: T): Promise<void> }) =>
    (event: SQSBatchEvent) => Promise<SQSBatchResponse>,
  fifo = false,
) {
  describe(name, () => {
    function setup() {
      const process = jest.fn<(message: T) => Promise<void>>().mockResolvedValue(undefined);
      return { process, handler: createHandler({ process }) };
    }

    it("parses every successful record, preserving saved fields and stripping unknown fields", async () => {
      const { process, handler } = setup();
      const response = await handler({ Records: [
        record("first", { ...message, ignored: true }), record("second", message),
      ] });
      expect(response).toEqual({ batchItemFailures: [] });
      expect(process.mock.calls).toEqual([[message], [message]]);
    });

    it("reports failures and preserves standard or FIFO failure semantics", async () => {
      const { process, handler } = setup();
      process.mockRejectedValueOnce(new Error("worker failed"))
        .mockResolvedValueOnce(undefined)
        .mockImplementationOnce(() => { throw new Error("synchronous worker failure"); });
      const response = await handler({ Records: [
        record("worker-rejection", message), { messageId: "bad-json", body: "{" },
        record("success-middle", message), record("worker-throw", message),
        record("success-last", message),
      ] });
      expect(response).toEqual({ batchItemFailures: fifo ? [
        { itemIdentifier: "worker-rejection" }, { itemIdentifier: "bad-json" },
        { itemIdentifier: "success-middle" }, { itemIdentifier: "worker-throw" },
        { itemIdentifier: "success-last" },
      ] : [
        { itemIdentifier: "worker-rejection" }, { itemIdentifier: "bad-json" },
        { itemIdentifier: "worker-throw" },
      ] });
      expect(process).toHaveBeenCalledTimes(fifo ? 1 : 4);
    });

    it.each([
      "not JSON", "null", "[]", "{}",
      JSON.stringify({ ...message, version: 2 }),
      JSON.stringify({ ...message, status: { ...message.status, timestamp: -1 } }),
    ])("rejects malformed or invalid messages before invoking the worker: %s", async body => {
      const { process, handler } = setup();
      expect(await handler({ Records: [{ messageId: "invalid", body }] }))
        .toEqual({ batchItemFailures: [{ itemIdentifier: "invalid" }] });
      expect(process).not.toHaveBeenCalled();
    });

    it("returns an empty failure list for an empty batch without invoking the worker", async () => {
      const { process, handler } = setup();
      expect(await handler({ Records: [] })).toEqual({ batchItemFailures: [] });
      expect(process).not.toHaveBeenCalled();
    });

    it("awaits each record including a delayed final rejection before returning", async () => {
      const { process, handler } = setup();
      let finishFirst!: () => void;
      let failLast!: (error: Error) => void;
      process.mockImplementationOnce(() => new Promise<void>(resolve => { finishFirst = resolve; }))
        .mockImplementationOnce(() => new Promise<void>((_, reject) => { failLast = reject; }));
      let finished = false;
      const pending = handler({ Records: [record("first", message), record("last", message)] })
        .then(response => { finished = true; return response; });
      await new Promise(resolve => setImmediate(resolve));
      expect(process).toHaveBeenCalledTimes(1);
      expect(finished).toBe(false);
      finishFirst();
      await new Promise(resolve => setImmediate(resolve));
      expect(process).toHaveBeenCalledTimes(2);
      expect(finished).toBe(false);
      failLast(new Error("late failure"));
      expect(await pending).toEqual({ batchItemFailures: [{ itemIdentifier: "last" }] });
      expect(finished).toBe(true);
    });
  });
}

boundaryTests("FollowerWorker Lambda boundary", post, createFollowerWorkerHandler);
boundaryTests("FeedUpdateWorker Lambda boundary", job, createFeedUpdateWorkerHandler, true);

it("FIFO preserves preceding successes but does not process the suffix after malformed JSON", async () => {
  const process = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const handler = createFeedUpdateWorkerHandler({ process });
  expect(await handler({ Records: [record("ok", job), { messageId: "bad", body: "{" }, record("later", job)] }))
    .toEqual({ batchItemFailures: [{ itemIdentifier: "bad" }, { itemIdentifier: "later" }] });
  expect(process).toHaveBeenCalledTimes(1);
});

it.each([undefined, [], [" "], Array(101).fill("@reader")])(
  "feed boundary validates recipient aliases rather than accepting a post envelope: %#", async recipientAliases => {
    const process = jest.fn<(message: FeedUpdateMessage) => Promise<void>>();
    const handler = createFeedUpdateWorkerHandler({ process });
    expect(await handler({ Records: [record("invalid-recipients", { ...post, recipientAliases })] }))
      .toEqual({ batchItemFailures: [{ itemIdentifier: "invalid-recipients" }] });
    expect(process).not.toHaveBeenCalled();
  },
);
