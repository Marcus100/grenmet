// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const requireSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session", () => ({ requireSession }));
vi.mock("../actions", () => ({ acceptInvitation: vi.fn() }));
vi.mock("@/components/account-page", () => ({
  AccountPage: ({
    children,
    description,
    title,
  }: {
    children?: React.ReactNode;
    description?: string;
    title: string;
  }) => (
    <main>
      <h1>{title}</h1>
      <p>{description}</p>
      {children}
    </main>
  ),
}));

import AcceptInvitationPage from "./page";

async function show(params: Record<string, string>) {
  render(await AcceptInvitationPage({ searchParams: Promise.resolve(params) }));
}

afterEach(() => vi.clearAllMocks());

describe("/organisations/accept", () => {
  it("asks for a session that returns to the same link", async () => {
    await show({ token: "abc_DEF-123456" });
    expect(requireSession).toHaveBeenCalledWith(
      "/organisations/accept?token=abc_DEF-123456"
    );
  });

  it("returns to the organisations page when there is no token", async () => {
    await show({});
    expect(requireSession).toHaveBeenCalledWith("/organisations");
  });

  it("carries the token in a hidden field that the action posts", async () => {
    await show({ token: "abc_DEF-123456" });
    const field = document.querySelector<HTMLInputElement>(
      'input[name="token"]'
    );
    expect(field?.type).toBe("hidden");
    expect(field?.value).toBe("abc_DEF-123456");
    expect(
      screen.getByRole("button", { name: "Accept invitation" })
    ).toBeTruthy();
  });

  it("offers no accept button without a token", async () => {
    await show({});
    expect(screen.queryByRole("button")).toBeNull();
    expect(
      screen.getByText("Open the link from your invitation email to accept it.")
    ).toBeTruthy();
  });

  it("explains a wrong-email refusal with fixed text", async () => {
    await show({ token: "abc_DEF-123456", notice: "wrong-email" });
    expect(screen.getByRole("alert").textContent).toContain(
      "different email address"
    );
  });
});
