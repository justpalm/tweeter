/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { afterEach, expect, it, jest } from "@jest/globals";
import { StatusService } from "../../../../tweeter-server/src/model/service/StatusService";
import { statusFixture } from "../net/helpers/statusFixture";

afterEach(() => { jest.restoreAllMocks(); });
const input = { post: "Saved content  ", timestamp: 0,
  user: { alias: "@spoof", firstName: "Fake", lastName: "Profile", imageUrl: "fake.png" } };

function setup() {
  const f = statusFixture();
  const create = jest.spyOn(f.story, "createStatus");
  const send = jest.spyOn(f.postQueue, "send");
  // The HTTP posting path must never enumerate followers or write/read feeds.
  jest.spyOn(f.factory, "getFollowDAO").mockImplementation(() => { throw new Error("Unexpected follower access"); });
  jest.spyOn(f.factory, "getFeedDAO").mockImplementation(() => { throw new Error("Unexpected feed access"); });
  return { ...f, create, send, service: new StatusService(f.factory, () => 1000, f.postQueue) };
}

it("does not enqueue until story persistence completes; sends only the exact saved server status", async () => {
  const f = setup();
  // Capture the original fixture implementation rather than recursing through its spy.
  const originalSave = f.create.getMockImplementation()!;
  let finishSave!: () => void;
  f.create.mockImplementationOnce(async status => {
    await new Promise<void>(resolve => { finishSave = resolve; });
    return originalSave(status);
  });
  const pending = f.service.postStatus("session", input);
  await new Promise(resolve => setImmediate(resolve));
  expect(f.send).not.toHaveBeenCalled();
  expect(f.stories.size).toBe(0);
  finishSave();
  await pending;
  const saved = f.stories.get("@owner")![0];
  expect(saved).toEqual({ post: input.post, timestamp: 1000, user: f.profiles.get("@owner")!.dto });
  expect(f.send.mock.calls).toEqual([[{ version: 1, status: saved }]]);
  expect(f.send.mock.calls[0][0].status).toBe(saved);
  expect(f.feeds.size).toBe(0);
});

it("enqueues only the final successfully saved identity after timestamp collisions", async () => {
  const f = setup();
  f.create.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
  await f.service.postStatus("session", input);
  expect(f.create.mock.calls.map(([status]) => status.timestamp)).toEqual([1000, 1001, 1002]);
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.send.mock.calls[0][0].status).toBe(f.stories.get("@owner")![0]);
  expect(f.send.mock.calls[0][0].status.timestamp).toBe(1002);
});

it("propagates a story write failure without queue sends or application retries", async () => {
  const f = setup();
  const failure = new Error("ambiguous story write");
  f.create.mockRejectedValue(failure);
  await expect(f.service.postStatus("session", input)).rejects.toBe(failure);
  expect(f.create).toHaveBeenCalledTimes(1);
  expect(f.send).not.toHaveBeenCalled();
});

it("does not enqueue if all ten conditional story insertions collide", async () => {
  const f = setup();
  f.create.mockResolvedValue(false);
  await expect(f.service.postStatus("session", input)).rejects.toThrow("timestamp busy");
  expect(f.create).toHaveBeenCalledTimes(10);
  expect(f.send).not.toHaveBeenCalled();
});

it.each([false, true])("retains the story without resaving/resending when acceptance fails (possibly accepted: %s)", async accepted => {
  const f = setup();
  f.send.mockImplementationOnce(async message => {
    if (accepted) f.posts.push(message); // Simulate acceptance followed by lost confirmation.
    throw new Error("sensitive transport details");
  });
  await expect(f.service.postStatus("session", input)).rejects.toThrow(
    /^internal-server-error: Story saved, but feed delivery acceptance could not be confirmed; posting again may create a duplicate$/,
  );
  expect(f.create).toHaveBeenCalledTimes(1);
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.stories.get("@owner")).toHaveLength(1);
  expect(f.posts).toHaveLength(accepted ? 1 : 0);
  expect(f.feeds.size).toBe(0);
});

it("treats an explicit new HTTP submission after enqueue failure as a new post, not recovery", async () => {
  const f = setup();
  f.send.mockRejectedValueOnce(new Error("timeout"));
  await expect(f.service.postStatus("session", input)).rejects.toThrow("Story saved");
  await f.service.postStatus("session", input);
  expect(f.stories.get("@owner")!.map(status => status.timestamp)).toEqual([1000, 1001]);
  expect(f.send).toHaveBeenCalledTimes(2);
});

it("rejects an unwired queue before any story save, with no synchronous fallback", async () => {
  const f = setup();
  await expect(new StatusService(f.factory).postStatus("session", input)).rejects.toThrow("Post queue is required");
  expect(f.create).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

it.each(["missing", "expired"])("authenticates %s sessions before story writes or queue sends", async token => {
  const f = setup();
  await expect(f.service.postStatus(token, input)).rejects.toThrow("unauthorized:");
  expect(f.create).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

it.each([" ", "x".repeat(10001)])("rejects invalid content before saving or sending: %#", async post => {
  const f = setup();
  await expect(f.service.postStatus("session", { ...input, post })).rejects.toThrow("bad-request:");
  expect(f.create).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});
