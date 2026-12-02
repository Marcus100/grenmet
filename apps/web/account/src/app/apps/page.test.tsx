// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const listAccountApps = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/account-apps", () => ({ listAccountApps }));
vi.mock("@barrelsgd/auth/server", () => ({
  readSessionCookie: vi.fn().mockResolvedValue("account-session"),
}));
vi.mock("@/lib/auth-config", () => ({ getAuthConfig: () => ({}) }));
vi.mock("./actions", () => ({
  joinAppFromAccount: vi.fn(),
  leaveAppFromAccount: vi.fn(),
}));
vi.mock("@/components/account-page", () => ({
  AccountPage: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/settings-rows", () => ({
  SettingsSection: ({ children }: { children: React.ReactNode }) => (
    <section>{children}</section>
  ),
  SettingsRow: ({
    action,
    children,
    description,
    title,
  }: {
    action?: React.ReactNode;
    children?: React.ReactNode;
    description?: React.ReactNode;
    title: string;
  }) => (
    <div data-testid={title}>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
      {children}
    </div>
  ),
  StatusBadge: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));

import AppsPage from "./page";

async function show(params: Record<string, string> = {}) {
  render(await AppsPage({ searchParams: Promise.resolve(params) }));
}

afterEach(() => vi.clearAllMocks());

describe("/apps", () => {
  it("offers Leave on a joined app and Join on one not joined", async () => {
    listAccountApps.mockResolvedValue([
      {
        key: "events",
        label: "Barrels Events",
        joined: true,
        can_join: true,
        pending: false,
        can_leave: true,
      },
      {
        key: "docs",
        label: "Docs",
        joined: false,
        can_join: true,
        pending: false,
        can_leave: true,
      },
    ]);
    await show();
    expect(
      within(screen.getByTestId("Barrels Events")).getByRole("button", {
        name: "Leave",
      })
    ).toBeTruthy();
    expect(
      within(screen.getByTestId("Docs")).getByRole("button", { name: "Join" })
    ).toBeTruthy();
  });

  it("hides the leave note on an app that is not joined", async () => {
    listAccountApps.mockResolvedValue([
      {
        key: "docs",
        label: "Docs",
        joined: false,
        can_join: true,
        pending: false,
        can_leave: true,
      },
      {
        key: "events",
        label: "Barrels Events",
        joined: true,
        can_join: true,
        pending: false,
        can_leave: true,
      },
    ]);
    await show();
    const note = "Leaving ends your sessions in this app.";
    expect(
      within(screen.getByTestId("Docs")).queryByText(note, { exact: false })
    ).toBeNull();
    expect(
      within(screen.getByTestId("Docs")).getByText(
        "Join to ask for access. An administrator approves it."
      )
    ).toBeTruthy();
    expect(
      within(screen.getByTestId("Barrels Events")).getByText(note, {
        exact: false,
      })
    ).toBeTruthy();
  });

  it("offers Join on a staff app, then shows the wait for approval", async () => {
    listAccountApps.mockResolvedValue([
      {
        key: "gaa-admin",
        label: "GAA Admin",
        joined: false,
        can_join: true,
        pending: false,
        can_leave: false,
      },
    ]);
    await show();
    const row = screen.getByTestId("GAA Admin");
    expect(within(row).getByRole("button", { name: "Join" })).toBeTruthy();
    expect(
      within(row).getByText(
        "Join to ask for access. An administrator approves it."
      )
    ).toBeTruthy();

    document.body.innerHTML = "";
    listAccountApps.mockResolvedValue([
      {
        key: "gaa-admin",
        label: "GAA Admin",
        joined: false,
        can_join: true,
        pending: true,
        can_leave: false,
      },
    ]);
    await show();
    const waiting = screen.getByTestId("GAA Admin");
    expect(within(waiting).queryByRole("button")).toBeNull();
    expect(within(waiting).getByText("Waiting for approval")).toBeTruthy();
  });

  it("shows no button for apps granted by an administrator", async () => {
    listAccountApps.mockResolvedValue([
      {
        key: "cms",
        label: "GMS content",
        joined: false,
        can_join: false,
        pending: false,
        can_leave: false,
      },
      {
        key: "gaa-admin",
        label: "GAA Admin",
        joined: true,
        can_join: true,
        pending: false,
        can_leave: false,
      },
    ]);
    await show();
    for (const name of ["GMS content", "GAA Admin"]) {
      const row = screen.getByTestId(name);
      expect(within(row).queryByRole("button")).toBeNull();
      expect(
        within(row).getByText("Access is given by an administrator.")
      ).toBeTruthy();
    }
  });

  it("shows a fixed message for a known notice and ignores anything else", async () => {
    listAccountApps.mockResolvedValue([]);
    await show({ notice: "left" });
    expect(screen.getByRole("status").textContent).toContain(
      "You left the app"
    );
    document.body.innerHTML = "";
    await show({ notice: "<script>alert(1)</script>" });
    expect(screen.queryByRole("status")).toBeNull();
  });
});
