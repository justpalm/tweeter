// AI-assisted: see AI-ATTRIBUTION.md
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { AuthToken, User } from "tweeter-shared";
import { PostStatusPresenter, PostStatusView } from "../../src/presenter/PostStatusPresenter";

const token = new AuthToken("abc123", Date.now());
const user = new User("Justin", "P", "anything", "a");

describe("PostStatusPresenter", () => {
  let view: PostStatusView;
  let presenter: PostStatusPresenter;
  let postStatus: jest.MockedFunction<() => Promise<void>>;

  beforeEach(() => {
    view = {
      authToken: token, isLoading: false, post: "Hello world!",
      setPost: jest.fn(), setIsLoading: jest.fn(),
      displayInfoMessage: jest.fn(() => "toast-id"), deleteMessage: jest.fn(),
      displayErrorMessage: jest.fn(),
    };
    postStatus = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
    presenter = new PostStatusPresenter(view);
    Object.defineProperty(presenter, "_service", { value: { postStatus } });
  });

  it("posts a status and clears the form", async () => {
    await presenter.submitPost("Hello world!", user, token);
    await Promise.resolve();
    expect(view.setIsLoading).toHaveBeenCalledWith(true);
    expect(view.displayInfoMessage).toHaveBeenNthCalledWith(1, "Posting status...", 0);
    expect(postStatus).toHaveBeenCalledWith(token, expect.objectContaining({
      post: "Hello world!", user,
    }));
    expect(view.setPost).toHaveBeenCalledWith("");
    expect(view.displayInfoMessage).toHaveBeenNthCalledWith(2, "Status posted!", 2000);
    expect(view.deleteMessage).toHaveBeenCalledWith("toast-id");
  });

  it("reports an error without clearing or acknowledging the post", async () => {
    postStatus.mockRejectedValue(new Error("An error occured"));
    await presenter.submitPost("Hello world!", user, token);
    await Promise.resolve();
    expect(view.displayErrorMessage).toHaveBeenCalledWith(
      "Failed to post the status because of exception: An error occured",
    );
    expect(view.setPost).not.toHaveBeenCalled();
    expect(view.displayInfoMessage).not.toHaveBeenCalledWith("Status posted!", 2000);
    expect(view.deleteMessage).toHaveBeenCalledWith("toast-id");
  });
});
