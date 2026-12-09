/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { AuthToken, Status, User } from "tweeter-shared";
import { handler } from "../../../../tweeter-server/src/lambda/status/PostStatusLambda";
import * as server from "../../../../tweeter-server/src/model/service/StatusService";
import { StatusService } from "../../../src/model.service/StatusService";

import { installStatusFixture } from "./helpers/statusFixture";
import { AWSDAOFactory } from "../../../../tweeter-server/src/model/dao/factory/AWSDAOFactory";
import { SQSMessageQueue } from "../../../../tweeter-server/src/model/queue/sqs/SQSMessageQueue";
import { SendMessageCommand, SQSClient } from "../../../../tweeter-server/node_modules/@aws-sdk/client-sqs";

const user = new User("Student", "Author", "@student", "https://example.com/author.png");
const status = new Status("Hello @allen!\nVisit https://example.com", user, 0);
const token = new AuthToken("post-token", 123456);
const request = { token: "post-token", newStatus: status.dto };

let fixture: ReturnType<typeof installStatusFixture>;
beforeEach(() => { fixture = installStatusFixture("@student"); });

afterEach(() => { jest.restoreAllMocks(); });

describe("postStatus local client/server path", () => {
  it("enforces the complete saved-item budget in the real posting handler before saving or sending", async () => {
    await expect(handler({ ...request, newStatus: { ...request.newStatus, post: "x".repeat(1000) } }))
      .rejects.toThrow("bad-request: Post is too large");
    expect(fixture.stories.size).toBe(0);
    expect(SQSMessageQueue.prototype.send).not.toHaveBeenCalled();
  });

  it("checks the stored profile size rather than trusting a small supplied client profile", async () => {
    fixture.profiles.set("@student", new User("x".repeat(1000), "Author", "@student", "photo.png"));
    await expect(handler(request)).rejects.toThrow("bad-request: Post is too large");
    expect(fixture.stories.size).toBe(0);
    expect(SQSMessageQueue.prototype.send).not.toHaveBeenCalled();
  });

  it.each([undefined, "   "])("rejects missing/blank POST_QUEUE_URL before saving: %s", async value => {
    if (value === undefined) delete process.env.POST_QUEUE_URL;
    else process.env.POST_QUEUE_URL = value;
    await expect(handler(request)).rejects.toThrow("internal-server-error: POST_QUEUE_URL is required");
    expect(fixture.stories.size).toBe(0);
    expect(SQSMessageQueue.prototype.send).not.toHaveBeenCalled();
  });

  it("routes the saved post through the real queue adapter and awaits SDK acceptance before success", async () => {
    jest.spyOn(SQSMessageQueue.prototype, "send").mockRestore();
    let accept!: (result: { MessageId: string }) => void;
    const send = jest.spyOn(SQSClient.prototype, "send").mockImplementation(() =>
      new Promise(resolve => { accept = resolve; }));
    let finished = false;
    const pending = handler(request).then(response => { finished = true; return response; });
    await new Promise(resolve => setImmediate(resolve));
    expect(finished).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBeInstanceOf(SendMessageCommand);
    const saved = fixture.stories.get("@student")![0];
    expect(send.mock.calls[0][0].input).toEqual({
      QueueUrl: process.env.POST_QUEUE_URL, MessageBody: JSON.stringify({ version: 1, status: saved }),
    });
    expect(saved.user).toEqual(fixture.profiles.get("@student")!.dto);
    expect(saved.timestamp).toBeGreaterThan(0);
    expect(fixture.feeds.size).toBe(0);
    accept({ MessageId: "accepted" });
    expect(await pending).toEqual({ success: true, message: null });
  });

  it("reports unconfirmed SDK acceptance without acknowledging, deleting, or resending the saved post", async () => {
    jest.spyOn(SQSMessageQueue.prototype, "send").mockRestore();
    const send = jest.spyOn(SQSClient.prototype, "send").mockImplementation(async () => ({}));
    await expect(handler(request)).rejects.toThrow("internal-server-error: Story saved");
    expect(fixture.stories.get("@student")).toHaveLength(1);
    expect(fixture.feeds.size).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends the token and status as JSON and receives an acknowledgement", async () => {
    const fetchMock = jest.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      expect(url).toBe("https://we8tshfgt5.execute-api.us-east-2.amazonaws.com/prod/lambda/status/post");
      expect(init?.method).toBe("POST");
      const body = JSON.parse(init?.body as string);
      expect(body).toEqual(request);
      const response = await handler(body);
      expect(response).toEqual({ success: true, message: null });
      return new Response(JSON.stringify(response));
    });
    await expect(new StatusService().postStatus(token, status)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits for the server service before reporting success", async () => {
    let finish!: () => void;
    const service = new server.StatusService(new AWSDAOFactory());
    jest.spyOn(server, "StatusService").mockImplementation(() => service);
    jest.spyOn(service, "postStatus")
      .mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    let completed = false;
    const result = handler(request).then(() => { completed = true; });
    await Promise.resolve();
    expect(completed).toBe(false);
    finish();
    await result;
    expect(completed).toBe(true);
  });

  it("propagates a server service failure", async () => {
    const service = new server.StatusService(new AWSDAOFactory());
    jest.spyOn(server, "StatusService").mockImplementation(() => service);
    jest.spyOn(service, "postStatus").mockRejectedValue(new Error("post failed"));
    await expect(handler(request)).rejects.toThrow("post failed");
  });

  it("reports an unsuccessful API response", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      success: false, message: "Post rejected",
    })));
    await expect(new StatusService().postStatus(token, status)).rejects.toThrow("Post rejected");
  });
});
