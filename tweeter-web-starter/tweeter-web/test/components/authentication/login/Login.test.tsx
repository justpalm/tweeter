import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { instance, mock, verify } from "@typestrong/ts-mockito";
import "@testing-library/jest-dom";
import Login from "../../../../src/components/authentication/login/Login";
import { LoginPresenter, LoginView } from "../../../../src/presenter/LoginPresenter";

function setup(presenter?: LoginPresenter) {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <Login
        originalUrl="/"
        presenter={presenter}
        presenterFactory={(view: LoginView) => new LoginPresenter(view)}
      />
    </MemoryRouter>,
  );
  return {
    user,
    button: screen.getByRole("button", { name: /Sign in/ }),
    alias: screen.getByLabelText("alias"),
    password: screen.getByLabelText("password"),
  };
}

describe("Login component", () => {
  it("starts disabled and enables when both fields contain text", async () => {
    const { user, button, alias, password } = setup();
    expect(button).toBeDisabled();
    await user.type(alias, "@alias");
    await user.type(password, "password");
    expect(button).toBeEnabled();
  });

  it("disables after either field is cleared", async () => {
    const { user, button, alias, password } = setup();
    await user.type(alias, "@alias");
    await user.type(password, "password");
    await user.clear(alias);
    expect(button).toBeDisabled();
    await user.type(alias, "@alias");
    expect(button).toBeEnabled();
    await user.clear(password);
    expect(button).toBeDisabled();
  });

  it("logs in with the entered alias and password", async () => {
    const mockPresenter = mock<LoginPresenter>();
    const presenter = instance(mockPresenter);
    const { user, button, alias, password } = setup(presenter);
    await user.type(alias, "@alias");
    await user.type(password, "password");
    await user.click(button);
    verify(mockPresenter.login("password", "@alias", false)).once();
  });
});
