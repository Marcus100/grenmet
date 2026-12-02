// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ load: vi.fn(), report: vi.fn() }));

class FakeAuthApiError extends Error {
  status: number;
  constructor(status: number) {
    super(String(status));
    this.status = status;
  }
}

vi.mock("@barrelsgd/auth", () => ({
  isAuthApiError: (error: unknown) => error instanceof FakeAuthApiError,
}));
vi.mock("@/components/account-page", () => ({
  AccountPage: ({
    children,
    title,
  }: {
    children: React.ReactNode;
    title: string;
  }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(async () => ({ accessToken: "token" })),
}));
vi.mock("@/lib/notification-preferences-api", () => ({
  getMyNotificationPreferences: mocks.load,
}));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));
vi.mock(
  "@/components/notification-preferences/notification-preferences-panel",
  () => ({
    NotificationPreferencesPanel: ({
      initialPreferences,
    }: {
      initialPreferences: { label: string }[];
    }) => (
      <ul>
        {initialPreferences.map((row) => (
          <li key={row.label}>{row.label}</li>
        ))}
      </ul>
    ),
  })
);

import NotificationPreferencesPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("NotificationPreferencesPage", () => {
  it("reads the choices on the server and hands them to the panel", async () => {
    mocks.load.mockResolvedValue([{ label: "Tickets issued" }]);
    render(await NotificationPreferencesPage());
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Notification preferences",
      })
    ).toBeInTheDocument();
    expect(screen.getByText("Tickets issued")).toBeInTheDocument();
    expect(mocks.load).toHaveBeenCalledWith("token");
  });

  it("offers a fresh sign-in on a refusal and reports nothing", async () => {
    mocks.load.mockRejectedValue(new FakeAuthApiError(403));
    render(await NotificationPreferencesPage());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "could not be opened with this sign-in"
    );
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
      "href",
      "/auth/start?returnTo=%2Fnotifications"
    );
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("reports a server failure", async () => {
    mocks.load.mockRejectedValue(new Error("down"));
    render(await NotificationPreferencesPage());
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(mocks.report).toHaveBeenCalledWith(
      expect.any(Error),
      "account-notification-preferences"
    );
  });
});
