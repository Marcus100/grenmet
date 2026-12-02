// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const getEffectiveAccess = vi.hoisted(() => vi.fn());
const reportError = vi.hoisted(() => vi.fn());

vi.mock("@barrelsgd/auth/server", () => ({ getEffectiveAccess }));
vi.mock("@/lib/auth-config", () => ({ getAuthConfig: () => ({}) }));
vi.mock("@/lib/report-error", () => ({ reportError }));
vi.mock("@/lib/session", () => ({
  requireSession: vi.fn().mockResolvedValue({ accessToken: "access" }),
}));
vi.mock("@/components/account-page", () => ({
  AccountPage: ({
    children,
    current,
  }: {
    children: React.ReactNode;
    current: string;
  }) => <main data-current={current}>{children}</main>,
}));

import AccessPage from "./page";

afterEach(() => vi.clearAllMocks());

describe("AccessPage", () => {
  it("lists roles and groups permissions by area", async () => {
    getEffectiveAccess.mockResolvedValue({
      is_superuser: false,
      permission_keys: ["hr.leave.approve", "hr.leave.view"],
      role_names: ["Approver"],
    });
    render(await AccessPage());
    expect(screen.getByText("Approver")).toBeInTheDocument();
    expect(screen.getByText("hr.leave.view")).toBeInTheDocument();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("shows a refresh message and reports when access cannot be read", async () => {
    getEffectiveAccess.mockRejectedValue(new Error("down"));
    render(await AccessPage());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Access details could not be loaded."
    );
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      "account-access"
    );
  });
});
