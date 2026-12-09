/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { expect, it, jest } from "@jest/globals";
import type { FollowDAO } from "../../../../tweeter-server/src/model/dao/FollowDAO";
import type { FeedUpdateQueue } from "../../../../tweeter-server/src/model/queue/MessageQueue";
import type { PostMessage } from "../../../../tweeter-server/src/model/queue/StatusMessages";
import { FollowerWorker } from "../../../../tweeter-server/src/model/worker/FollowerWorker";

const post: PostMessage = { version: 1, status: {
  post: "Saved post with original spacing  ", timestamp: 1796256000001,
  user: { alias: "@saved-author", firstName: "Saved", lastName: "Profile", imageUrl: "saved.png" },
} };

function setup() {
  const getFollowers = jest.fn<FollowDAO["getFollowers"]>();
  const send = jest.fn<FeedUpdateQueue["send"]>().mockResolvedValue(undefined);
  return { getFollowers, send, worker: new FollowerWorker({ getFollowers }, { send }) };
}

it("pages more than 100 followers with exclusive last-alias cursors and bounded jobs", async () => {
  const { getFollowers, send, worker } = setup();
  const aliases = Array.from({ length: 237 }, (_, i) => `@reader-${String(i).padStart(3, "0")}`);
  getFollowers.mockResolvedValueOnce({ aliases: aliases.slice(0, 100), hasMore: true })
    .mockResolvedValueOnce({ aliases: aliases.slice(100, 200), hasMore: true })
    .mockResolvedValueOnce({ aliases: aliases.slice(200), hasMore: false });
  await worker.process(post);
  expect(getFollowers.mock.calls).toEqual([
    ["@saved-author", 100, null], ["@saved-author", 100, aliases[99]],
    ["@saved-author", 100, aliases[199]],
  ]);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls.map(([job]) => job.recipientAliases.length)).toEqual([100, 100, 37]);
  expect(send.mock.calls.flatMap(([job]) => [...job.recipientAliases])).toEqual(aliases);
  for (const [job] of send.mock.calls) {
    expect(job).toEqual({ version: 1, status: post.status, recipientAliases: expect.any(Array) });
    expect(job.status).toBe(post.status);
  }
});

it("continues after a short nonterminal page rather than treating its size as the end", async () => {
  const { getFollowers, send, worker } = setup();
  getFollowers.mockResolvedValueOnce({ aliases: ["@a"], hasMore: true })
    .mockResolvedValueOnce({ aliases: ["@b"], hasMore: false });
  await worker.process(post);
  expect(getFollowers).toHaveBeenNthCalledWith(2, "@saved-author", 100, "@a");
  expect(send.mock.calls.map(([job]) => job.recipientAliases)).toEqual([["@a"], ["@b"]]);
});

it("completes an empty follower set without publishing an empty job", async () => {
  const { getFollowers, send, worker } = setup();
  getFollowers.mockResolvedValue({ aliases: [], hasMore: false });
  await expect(worker.process(post)).resolves.toBeUndefined();
  expect(getFollowers).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

it("handles an empty terminal page after a prior page was published", async () => {
  const { getFollowers, send, worker } = setup();
  getFollowers.mockResolvedValueOnce({ aliases: ["@a"], hasMore: true })
    .mockResolvedValueOnce({ aliases: [], hasMore: false });
  await worker.process(post);
  expect(getFollowers).toHaveBeenNthCalledWith(2, "@saved-author", 100, "@a");
  expect(send).toHaveBeenCalledTimes(1);
});

it("awaits acceptance before reading another page and before completing the final job", async () => {
  const { getFollowers, send, worker } = setup();
  let acceptFirst!: () => void;
  let acceptLast!: () => void;
  send.mockImplementationOnce(() => new Promise<void>(resolve => { acceptFirst = resolve; }))
    .mockImplementationOnce(() => new Promise<void>(resolve => { acceptLast = resolve; }));
  getFollowers.mockResolvedValueOnce({ aliases: ["@a"], hasMore: true })
    .mockResolvedValueOnce({ aliases: ["@b"], hasMore: false });
  let finished = false;
  const pending = worker.process(post).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  expect(getFollowers).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
  expect(finished).toBe(false);
  acceptFirst();
  await new Promise(resolve => setImmediate(resolve));
  expect(getFollowers).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(2);
  expect(finished).toBe(false);
  acceptLast();
  await pending;
  expect(finished).toBe(true);
});

it("propagates an initial page-read failure without publishing", async () => {
  const { getFollowers, send, worker } = setup();
  const failure = new Error("read failed");
  getFollowers.mockRejectedValue(failure);
  await expect(worker.process(post)).rejects.toBe(failure);
  expect(getFollowers).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

it("propagates a later page-read failure after earlier publication", async () => {
  const { getFollowers, send, worker } = setup();
  const failure = new Error("next read failed");
  getFollowers.mockResolvedValueOnce({ aliases: ["@a"], hasMore: true }).mockRejectedValueOnce(failure);
  await expect(worker.process(post)).rejects.toBe(failure);
  expect(getFollowers).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(1);
});

it("stops on partial publication failure; explicit retry republishes earlier jobs with the same saved status", async () => {
  const { getFollowers, send, worker } = setup();
  const failure = new Error("acceptance unknown");
  const first = { aliases: ["@a"], hasMore: true };
  const second = { aliases: ["@b"], hasMore: true };
  getFollowers.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    .mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    .mockResolvedValueOnce({ aliases: ["@c"], hasMore: false });
  send.mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure);
  await expect(worker.process(post)).rejects.toBe(failure);
  expect(getFollowers).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(2);
  // A future queue boundary retries the original record, not a new HTTP post.
  await worker.process(post);
  expect(getFollowers.mock.calls.map(call => call[2])).toEqual([null, "@a", null, "@a", "@b"]);
  expect(send.mock.calls.map(([job]) => job.recipientAliases)).toEqual([
    ["@a"], ["@b"], ["@a"], ["@b"], ["@c"],
  ]);
  expect(send.mock.calls[2][0]).toEqual(send.mock.calls[0][0]);
  expect(send.mock.calls[3][0]).toEqual(send.mock.calls[1][0]);
  for (const [job] of send.mock.calls) expect(job.status).toBe(post.status);
});

it("rejects an impossible empty nonterminal page rather than acknowledging incomplete work", async () => {
  const { getFollowers, send, worker } = setup();
  getFollowers.mockResolvedValue({ aliases: [], hasMore: true });
  await expect(worker.process(post)).rejects.toThrow("no continuation alias");
  expect(getFollowers).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});
