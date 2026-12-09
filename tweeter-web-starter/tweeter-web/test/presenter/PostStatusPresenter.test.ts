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
    expect(view.setIsLoading).toHaveBeenCalledWith(true);
    expect(view.displayInfoMessage).toHaveBeenNthCalledWith(1, "Posting status...", 0);
    expect(postStatus).toHaveBeenCalledWith(token, expect.objectContaining({
      post: "Hello world!", user,
    }));
    expect(view.setPost).toHaveBeenCalledWith("");
    expect(view.displayInfoMessage).toHaveBeenNthCalledWith(2, "Successfully Posted!", 2000);
    expect(view.deleteMessage).toHaveBeenCalledWith("toast-id");
  });

  it("reports an error without clearing or acknowledging the post", async () => {
    postStatus.mockRejectedValue(new Error("An error occured"));
    await presenter.submitPost("Hello world!", user, token);
    expect(view.displayErrorMessage).toHaveBeenCalledWith(
      "Failed to post the status",
    );
    expect(view.setPost).not.toHaveBeenCalled();
    expect(view.displayInfoMessage).not.toHaveBeenCalledWith("Successfully Posted!", 2000);
    expect(view.deleteMessage).toHaveBeenCalledWith("toast-id");
  });

  it("explains an oversized-post rejection and retains the draft without a success message", async () => {
    const detail = "Post is too large. Shorten the text; your author information also counts toward the size limit.";
    postStatus.mockRejectedValue(new Error(`bad-request: ${detail}`));
    await presenter.submitPost("Large draft", user, token);
    expect(view.displayErrorMessage).toHaveBeenCalledWith(detail);
    expect(view.setPost).not.toHaveBeenCalled();
    expect(view.displayInfoMessage).not.toHaveBeenCalledWith("Successfully Posted!", 2000);
  });

  it("keeps submission pending until posting and view updates finish", async () => {
    let finishPost!: () => void;
    postStatus.mockReturnValue(new Promise<void>(resolve => { finishPost = resolve; }));
    let completed = false;
    const submission = presenter.submitPost("Hello world!", user, token)
      .then(() => { completed = true; });

    // Drain microtasks while the service is deliberately still pending.
    await Promise.resolve();
    await Promise.resolve();
    expect(completed).toBe(false);
    expect(view.setPost).not.toHaveBeenCalled();
    expect(view.displayInfoMessage).not.toHaveBeenCalledWith("Successfully Posted!", 2000);

    finishPost();
    await submission;
    expect(completed).toBe(true);
    expect(view.displayInfoMessage).toHaveBeenCalledWith("Successfully Posted!", 2000);
    expect(view.deleteMessage).toHaveBeenCalledWith("toast-id");
    expect(view.setIsLoading).toHaveBeenLastCalledWith(false);
  });
});
