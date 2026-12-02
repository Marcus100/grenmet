import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { deleteMyAccountAction } = vi.hoisted(() => ({
  deleteMyAccountAction: vi.fn(),
}));
vi.mock("./actions", () => ({ deleteMyAccountAction }));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/use-hydrated", () => ({ useHydrated: () => true }));

import { DeleteAccountForm } from "./delete-account-form";

const ERASE_LABEL = /Also erase my details/u;

afterEach(() => {
  cleanup();
  deleteMyAccountAction.mockReset();
});

function button(): HTMLElement {
  return screen.getByRole("button", { name: "Delete my account" });
}

function type(value: string): void {
  fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), {
    target: { value },
  });
}

describe("DeleteAccountForm", () => {
  it("keeps the button off until DELETE is typed exactly", () => {
    render(<DeleteAccountForm homeHref="https://barrels.gd" />);
    expect(button()).toBeDisabled();
    type("delete");
    expect(button()).toBeDisabled();
    type("DELETE");
    expect(button()).toBeEnabled();
  });

  it("sends the opt-in erase and then says the account is gone", async () => {
    deleteMyAccountAction.mockResolvedValue({ status: "deleted" });
    render(<DeleteAccountForm homeHref="https://barrels.gd" />);
    fireEvent.click(screen.getByLabelText(ERASE_LABEL));
    type("DELETE");
    fireEvent.click(button());
    expect(
      await screen.findByText("Your account is deleted")
    ).toBeInTheDocument();
    expect(deleteMyAccountAction).toHaveBeenCalledWith({
      confirmation: "DELETE",
      eraseBusinessContacts: true,
    });
    expect(screen.getByRole("link", { name: "Go to Barrels" })).toHaveAttribute(
      "href",
      "https://barrels.gd"
    );
  });

  it("does not erase business contacts unless asked", async () => {
    deleteMyAccountAction.mockResolvedValue({ status: "deleted" });
    render(<DeleteAccountForm homeHref="https://barrels.gd" />);
    type("DELETE");
    fireEvent.click(button());
    await waitFor(() =>
      expect(deleteMyAccountAction).toHaveBeenCalledWith({
        confirmation: "DELETE",
        eraseBusinessContacts: false,
      })
    );
  });

  it("shows a refusal and keeps the form", async () => {
    deleteMyAccountAction.mockResolvedValue({
      status: "error",
      message:
        "You are still employed. Contact HR before deleting your account.",
    });
    render(<DeleteAccountForm homeHref="https://barrels.gd" />);
    type("DELETE");
    fireEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You are still employed."
    );
    expect(button()).toBeInTheDocument();
  });
});
