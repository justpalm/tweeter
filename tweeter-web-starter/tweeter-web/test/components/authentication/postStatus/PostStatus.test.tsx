import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { anything, instance, mock, verify } from "@typestrong/ts-mockito";
import "@testing-library/jest-dom";
import PostStatus from "../../../../src/components/postStatus/PostStatus";
import { PostStatusPresenter } from "../../../../src/presenter/PostStatusPresenter";
import { useUserInfoHook } from "../../../../src/components/userInfo/UserInfoHooks";
import { AuthToken, User } from "tweeter-shared";

jest.mock("../../../../src/components/userInfo/UserInfoHooks", () => ({
  ...jest.requireActual("../../../../src/components/userInfo/UserInfoHooks"),
  __esModule: true,
  useUserInfoHook: jest.fn(),
}));

const token = new AuthToken("abc123", Date.now());
const user = new User("Justin", "P", "anything", "a");

function setup(presenter?: PostStatusPresenter) {
  (useUserInfoHook as jest.Mock).mockReturnValue({ currentUser: user, authToken: token });
  const event = userEvent.setup();
  render(
    <MemoryRouter>
      <PostStatus presenter={presenter} />
    </MemoryRouter>,
  );
  return {
    event,
    post: screen.getByLabelText("post status text area"),
    postButton: screen.getByRole("button", { name: /Post Status/ }),
    clearButton: screen.getByLabelText("clear status button"),
  };
}

describe("PostStatus component", () => {
  it("toggles both buttons based on text", async () => {
    const view = setup();
    expect(view.postButton).toBeDisabled();
    expect(view.clearButton).toBeDisabled();
    await view.event.type(view.post, "Hello world!");
    expect(view.postButton).toBeEnabled();
    expect(view.clearButton).toBeEnabled();
    await view.event.click(view.clearButton);
    expect(view.postButton).toBeDisabled();
    expect(view.clearButton).toBeDisabled();
  });

  it("posts the entered text", async () => {
    const mockPresenter = mock<PostStatusPresenter>();
    const view = setup(instance(mockPresenter));
    await view.event.type(view.post, "Hello world!");
    await view.event.click(view.postButton);
    verify(mockPresenter.submitPost("Hello world!", user, token, anything())).once();
  });
});
