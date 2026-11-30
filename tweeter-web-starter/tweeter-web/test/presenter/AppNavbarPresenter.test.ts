// AI-assisted: see AI-ATTRIBUTION.md
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { AuthToken } from "tweeter-shared";
import { AppNavbarPresenter, AppNavbarView } from "../../src/presenter/AppNavbarPresenter";

const token = new AuthToken("abc123", Date.now());

describe("AppNavbarPresenter", () => {
  let view: AppNavbarView;
  let presenter: AppNavbarPresenter;
  let logout: jest.MockedFunction<() => Promise<void>>;

  beforeEach(() => {
    view = {
      displayInfoMessage: jest.fn(() => "toast-id"), deleteMessage: jest.fn(),
      displayErrorMessage: jest.fn(), clearUserInfo: jest.fn(), navigate: jest.fn(),
    };
    logout = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
    presenter = new AppNavbarPresenter(view);
    Object.defineProperty(presenter, "_service", { value: { logout } });
  });

  it("shows progress, revokes the session, and logs out locally", async () => {
    await presenter.logOut(token);
    expect(view.displayInfoMessage).toHaveBeenCalledWith("Logging Out...", 0);
    expect(logout).toHaveBeenCalledWith(token);
    expect(view.deleteMessage).toHaveBeenCalledWith("toast-id");
    expect(view.clearUserInfo).toHaveBeenCalled();
    expect(view.navigate).toHaveBeenCalledWith("/login");
  });

  it.each([
    ["revocation failure", new Error("An error occurred"),
      "Signed out on this device, but could not revoke the server session: An error occurred"],
    ["expired session", new Error("unauthorized: Invalid or expired session"), null],
  ])("handles %s without blocking local logout", async (_label, error, message) => {
    logout.mockRejectedValue(error as Error);
    await presenter.logOut(token);
    if (message) expect(view.displayErrorMessage).toHaveBeenCalledWith(message);
    else expect(view.displayErrorMessage).not.toHaveBeenCalled();
    expect(view.deleteMessage).toHaveBeenCalledWith("toast-id");
    expect(view.clearUserInfo).toHaveBeenCalled();
    expect(view.navigate).toHaveBeenCalledWith("/login");
  });
});
