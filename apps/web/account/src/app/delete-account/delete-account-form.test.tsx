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

function sentForm(): FormData {
  const [, data] = deleteMyAccountAction.mock.calls[0] as [unknown, FormData];
  return data;
}

describe("DeleteAccountForm", () => {
  it("keeps the button off until DELETE is typed exactly", () => {
    render(<DeleteAccountForm />);
    expect(button()).toBeDisabled();
    type("delete");
    expect(button()).toBeDisabled();
    type("DELETE");
    expect(button()).toBeEnabled();
  });

  it("sends the typed word and the opt-in erase", async () => {
    deleteMyAccountAction.mockResolvedValue({ status: "idle" });
    render(<DeleteAccountForm />);
    fireEvent.click(screen.getByLabelText(ERASE_LABEL));
    type("DELETE");
    fireEvent.click(button());
    await waitFor(() => expect(deleteMyAccountAction).toHaveBeenCalled());
    expect(sentForm().get("confirmation")).toBe("DELETE");
    expect(sentForm().get("erase_business_contacts")).toBe("on");
  });

  it("leaves the erase out unless ticked", async () => {
    deleteMyAccountAction.mockResolvedValue({ status: "idle" });
    render(<DeleteAccountForm />);
    type("DELETE");
    fireEvent.click(button());
    await waitFor(() => expect(deleteMyAccountAction).toHaveBeenCalled());
    expect(sentForm().get("erase_business_contacts")).toBeNull();
  });

  it("shows a refusal and keeps the form", async () => {
    deleteMyAccountAction.mockResolvedValue({
      status: "error",
      message:
        "You are still employed. Contact HR before deleting your account.",
    });
    render(<DeleteAccountForm />);
    type("DELETE");
    fireEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You are still employed."
    );
    expect(button()).toBeInTheDocument();
  });

  it("offers a fresh sign-in that posts to the reauth route", async () => {
    deleteMyAccountAction.mockResolvedValue({
      status: "reauth",
      message: "For your safety, sign in again before deleting your account.",
    });
    render(<DeleteAccountForm />);
    type("DELETE");
    fireEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "For your safety, sign in again"
    );
    const again = screen.getByRole("button", { name: "Sign in again" });
    const form = again.closest("form");
    expect(form).toHaveAttribute("action", "/auth/reauth");
    expect(form).toHaveAttribute("method", "post");
  });
});
