/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { afterEach, expect, it, jest } from "@jest/globals";
import { AuthToken, User } from "tweeter-shared";
import { handler as followLambda } from "../../../../tweeter-server/src/lambda/follow/FollowLambda";
import { handler as unfollowLambda } from "../../../../tweeter-server/src/lambda/follow/UnfollowLambda";
import { FollowService } from "../../../src/model.service/FollowService";
import { FollowService as ServerFollowService } from "../../../../tweeter-server/src/model/service/FollowService";
import { ServerFacade } from "../../../src/model/net/ServerFacade";
import { UserInfoPresenter, UserInfoView } from "../../../src/presenter/UserInfoPresenter";

const token = new AuthToken("test-token", 0);
const user = new User("Amy", "Ames", "@amy", "image-url");
const request = { token: "test-token", userAlias: "@amy" };

afterEach(() => { jest.restoreAllMocks(); });

it.each(["follow", "unfollow"] as const)("returns counts through the %s client and Lambda", async operation => {
  const server = operation === "follow"
    ? jest.spyOn(ServerFollowService.prototype, "follow").mockResolvedValue([7, 3])
    : jest.spyOn(ServerFollowService.prototype, "unfollow").mockResolvedValue([7, 3]);
  jest.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    expect(String(url)).toContain(`/prod/lambda/${operation}`);
    expect(JSON.parse(init?.body as string)).toEqual(request);
    return new Response(JSON.stringify(
      operation === "follow" ? await followLambda(request) : await unfollowLambda(request),
    ));
  });
  const result = operation === "follow"
    ? await new FollowService().follow(token, user)
    : await new FollowService().unfollow(token, user);
  expect(result).toEqual([7, 3]);
  expect(server).toHaveBeenCalledWith("test-token", "@amy");
});

it.each(["follow", "unfollow"] as const)("propagates unsuccessful %s responses", async operation => {
  jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
    success: false, message: "User not found",
  })));
  const call = operation === "follow"
    ? new FollowService().follow(token, user)
    : new FollowService().unfollow(token, user);
  await expect(call).rejects.toThrow("User not found");
});

it.each(["follow", "unfollow"] as const)("rejects invalid %s counts", async operation => {
  jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
    success: true, message: null, followerCount: -1, followeeCount: 3,
  })));
  const call = operation === "follow"
    ? new ServerFacade().follow(request)
    : new ServerFacade().unfollow(request);
  await expect(call).rejects.toThrow(operation === "follow" ? "Invalid follow counts" : "Invalid unfollow counts");
});

it.each(["follow", "unfollow"] as const)("updates and cleans the presenter for %s", async operation => {
  let finish!: (response: Response) => void;
  jest.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view: UserInfoView = {
    setIsFollower: jest.fn(), setFollowerCount: jest.fn(), setFolloweeCount: jest.fn(),
    displayErrorMessage: jest.fn(), displayInfoMessage: jest.fn(() => "toast-id"), deleteMessage: jest.fn(),
  };
  const presenter = new UserInfoPresenter(view);
  const call = operation === "follow"
    ? presenter.followUser(token, user)
    : presenter.unfollowUser(token, user);
  expect(view.setIsFollower).not.toHaveBeenCalled();
  finish(new Response(JSON.stringify({
    success: true, message: null, followerCount: 7, followeeCount: 3,
  })));
  await call;
  expect(view.setIsFollower).toHaveBeenCalledWith(operation === "follow");
  expect(view.setFollowerCount).toHaveBeenCalledWith(7);
  expect(view.setFolloweeCount).toHaveBeenCalledWith(3);
  expect(view.deleteMessage).toHaveBeenCalledWith("toast-id");
});
