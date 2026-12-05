import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { saveUsernameAction } = vi.hoisted(() => ({
  saveUsernameAction: vi.fn(),
}));
vi.mock("@/app/profile/actions", () => ({ saveUsernameAction }));

import { UsernameForm } from "./username-form";

const ONCE_WARNING = /change your username once, within 14 days/u;

beforeEach(() => saveUsernameAction.mockReset());
afterEach(cleanup);

describe("UsernameForm", () => {
  it("warns before the first save and offers the suggestions", () => {
    render(
      <UsernameForm
        changeAllowedUntil={null}
        current="kezia-1a2b3c"
        state="first"
        suggestions={["kezia.mitchell", "kezia"]}
      />
    );

    expect(screen.getByRole("note")).toHaveTextContent(ONCE_WARNING);
    expect(screen.getByRole("note")).toHaveTextContent("only Barrels support");
    expect(screen.getByLabelText("Username")).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "kezia.mitchell" }));

    expect(screen.getByLabelText("Username")).toHaveValue("kezia.mitchell");
  });

  it("says this is the last change and until when", () => {
    render(
      <UsernameForm
        changeAllowedUntil="20 December 2026"
        current="kezia.m"
        state="fix"
        suggestions={[]}
      />
    );

    expect(screen.getByRole("note")).toHaveTextContent("your one change");
    expect(screen.getByRole("note")).toHaveTextContent("20 December 2026");
    expect(screen.getByLabelText("Username")).toHaveValue("kezia.m");
    expect(screen.queryByText("Suggestions")).toBeNull();
  });

  it("shows a refused name's reason beside the field", async () => {
    saveUsernameAction.mockResolvedValue({
      fieldErrors: {
        username: "That username isn't available. Choose another.",
      },
      formError: null,
      values: { username: "admin" },
    });
    render(
      <UsernameForm
        changeAllowedUntil={null}
        current="kezia"
        state="first"
        suggestions={[]}
      />
    );
    const button = screen.getByRole("button", { name: "Save username" });
    const formElement = button.closest("form");
    if (!formElement) throw new Error("form missing");
    fireEvent.submit(formElement);

    expect(
      await screen.findByText("That username isn't available. Choose another.")
    ).toBeInTheDocument();
  });
});
