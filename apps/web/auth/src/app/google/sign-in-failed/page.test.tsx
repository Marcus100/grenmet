// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import GoogleSignInFailedPage from "./page";

async function renderReason(reason: string | string[] | undefined) {
  const ui = await GoogleSignInFailedPage({
    searchParams: Promise.resolve({ reason }),
  });
  render(ui);
}

const IMG_TEXT = /<img/u;

const ACTION_LABELS = [
  "Create an account with email",
  "Sign in with email",
  "Try Google again",
];

/** The action buttons in order, leaving out the shell's header and support links. */
function actionLabels(): string[] {
  return within(screen.getByRole("main"))
    .getAllByRole("link")
    .map((link) => link.textContent ?? "")
    .filter((label) => ACTION_LABELS.includes(label));
}

describe("Google sign-in failed page", () => {
  it("explains a missing account and puts create first", async () => {
    await renderReason("no-account");
    expect(
      screen.getByRole("heading", {
        name: "We could not find a Barrels account for that Google email",
      })
    ).toBeInTheDocument();
    expect(actionLabels()).toEqual([
      "Create an account with email",
      "Sign in with email",
      "Try Google again",
    ]);
  });

  it("offers try-again first for any other failure", async () => {
    await renderReason("failed");
    expect(
      screen.getByRole("heading", { name: "Google sign-in did not complete" })
    ).toBeInTheDocument();
    expect(actionLabels()).toEqual([
      "Try Google again",
      "Sign in with email",
      "Create an account with email",
    ]);
  });

  it("links each action to the right place", async () => {
    await renderReason("no-account");
    expect(
      screen.getByRole("link", { name: "Create an account with email" })
    ).toHaveAttribute("href", "/");
    expect(
      screen.getByRole("link", { name: "Sign in with email" })
    ).toHaveAttribute("href", "/?method=password");
    expect(
      screen.getByRole("link", { name: "Try Google again" })
    ).toHaveAttribute("href", "/google/start");
  });

  it("falls back to the generic page for an unknown or repeated reason", async () => {
    await renderReason(["<img src=x>", "no-account"]);
    expect(
      screen.getByRole("heading", { name: "Google sign-in did not complete" })
    ).toBeInTheDocument();
    expect(screen.queryByText(IMG_TEXT)).toBeNull();
  });

  it("falls back to the generic page when there is no reason", async () => {
    await renderReason(undefined);
    expect(
      screen.getByRole("heading", { name: "Google sign-in did not complete" })
    ).toBeInTheDocument();
  });
});
