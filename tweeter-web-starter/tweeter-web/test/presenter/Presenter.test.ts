import { expect, it, jest } from "@jest/globals";
import { Presenter, View } from "../../src/presenter/Presenter";

class TestPresenter extends Presenter<View> {
  constructor(view: View) {
    super(view);
  }

  report(error: Error) {
    return this.doFailureReportingOperation(async () => { throw error; }, "load followers");
  }
}

it("shows concise messages without exposing exception details", async () => {
  const view: View = { displayErrorMessage: jest.fn() };
  const presenter = new TestPresenter(view);

  await presenter.report(new Error(
    "Client communicator POST failed:\nunauthorized: Invalid or expired session",
  ));
  expect(view.displayErrorMessage).toHaveBeenLastCalledWith("Invalid or expired session");

  await presenter.report(new Error("network unavailable"));
  expect(view.displayErrorMessage).toHaveBeenLastCalledWith("Failed to load followers");

  await presenter.report(new Error(
    "Client communicator POST failed: unauthorized: Feed must belong to the authenticated user",
  ));
  expect(view.displayErrorMessage).toHaveBeenLastCalledWith("Failed to load followers");

  await presenter.report(new Error(
    "Client communicator POST failed:\ninternal-server-error: Database unavailable",
  ));
  expect(view.displayErrorMessage).toHaveBeenLastCalledWith("Failed to load followers");
});
