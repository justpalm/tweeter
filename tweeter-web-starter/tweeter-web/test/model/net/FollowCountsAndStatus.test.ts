/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { afterEach, expect, it, jest } from "@jest/globals";
import { AuthToken, User } from "tweeter-shared";
import { handler as followerHandler } from "../../../../tweeter-server/src/lambda/follow/GetFollowerCountLambda";
import { handler as followeeHandler } from "../../../../tweeter-server/src/lambda/follow/GetFolloweeCountLambda";
import { handler as followingHandler } from "../../../../tweeter-server/src/lambda/follow/IsFollowingLambda";
import { FollowService as ServerFollowService } from "../../../../tweeter-server/src/model/service/FollowService";
import { FollowService } from "../../../src/model.service/FollowService";
import { ServerFacade } from "../../../src/model/net/ServerFacade";

const token = new AuthToken("test-token", 0);
const allen = new User("Allen", "Anderson", "@allen", "image-url");
const amy = new User("Amy", "Ames", "@amy", "image-url");
afterEach(() => { jest.restoreAllMocks(); });

it("returns follower and followee counts through the client and Lambdas", async () => {
  const follower = jest.spyOn(ServerFollowService.prototype, "getFollowerCount").mockResolvedValue(7);
  const followee = jest.spyOn(ServerFollowService.prototype, "getFolloweeCount").mockResolvedValue(3);
  jest.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const request = JSON.parse(init?.body as string);
    if (String(url).includes("/followers/count")) return new Response(JSON.stringify(await followerHandler(request)));
    return new Response(JSON.stringify(await followeeHandler(request)));
  });
  await expect(new FollowService().getFollowerCount(token, allen)).resolves.toBe(7);
  await expect(new FollowService().getFolloweeCount(token, allen)).resolves.toBe(3);
  expect(follower).toHaveBeenCalledWith("test-token", "@allen");
  expect(followee).toHaveBeenCalledWith("test-token", "@allen");
});

it.each([true, false])("returns is-following=%s through the client and Lambda", async result => {
  const server = jest.spyOn(ServerFollowService.prototype, "isFollowing").mockResolvedValue(result);
  jest.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    const request = JSON.parse(init?.body as string);
    expect(request).toEqual({ token: "test-token", followerAlias: "@allen", followeeAlias: "@amy" });
    return new Response(JSON.stringify(await followingHandler(request)));
  });
  await expect(new FollowService().isFollowing(token, allen, amy)).resolves.toBe(result);
  expect(server).toHaveBeenCalledWith("test-token", "@allen", "@amy");
});

it("propagates failed responses and rejects invalid read values", async () => {
  const request = { token: "test-token", userAlias: "@allen" };
  jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: false, message: "User not found", count: 0 })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, message: null, count: "7" })));
  await expect(new ServerFacade().getFollowerCount(request)).rejects.toThrow("User not found");
  await expect(new ServerFacade().getFollowerCount(request)).rejects.toThrow("Invalid follower count");

  jest.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ success: true, message: null, isFollowing: "false" })),
  );
  await expect(new ServerFacade().isFollowing({
    token: "test-token", followerAlias: "@allen", followeeAlias: "@amy",
  })).rejects.toThrow("Invalid following status");
});
