// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { changeAccountPassword } from "../actions";
import { ChangePasswordForm } from "./change-password-form";

const CONFIRM_LABEL = /Confirm/u;

vi.mock("../actions", () => ({ changeAccountPassword: vi.fn() }));

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("ChangePasswordForm", () => {
  it("asks for one new password field, then sends the user to sign in", async () => {
    vi.mocked(changeAccountPassword).mockResolvedValue(undefined);
    render(
      <ChangePasswordForm forgotPasswordHref="https://auth.test/forgot-password" />
    );
    fill("Current password", "old-password-123");
    fill("New password", "new-password-4567");
    expect(screen.queryByLabelText(CONFIRM_LABEL)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() =>
      expect(changeAccountPassword).toHaveBeenCalledWith(
        "old-password-123",
        "new-password-4567"
      )
    );
    expect(
      await screen.findByRole("link", {
        name: "Sign in with your new password",
      })
    ).toHaveAttribute("href", "/signin");
  });

  it("refuses a wrong current password, says so, and does not claim success", async () => {
    vi.mocked(changeAccountPassword).mockRejectedValue(new Error("wrong"));
    render(
      <ChangePasswordForm forgotPasswordHref="https://auth.test/forgot-password" />
    );
    fill("Current password", "not-my-password");
    fill("New password", "new-password-4567");
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password change failed. Check your current password and try again."
    );
    expect(
      screen.queryByRole("link", { name: "Sign in with your new password" })
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Current password")).toHaveValue(
      "not-my-password"
    );
  });
});
