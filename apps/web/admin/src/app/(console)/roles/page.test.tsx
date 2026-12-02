import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ listRoles: vi.fn() }));
const gate = vi.hoisted(() => ({ requireGate: vi.fn() }));
const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/roles-api", () => ({
  ...api,
  ROLE_LIST_SIZE: 100,
}));
vi.mock("@/lib/staff-gate", () => gate);
vi.mock("@/lib/report-error", () => report);
vi.mock("@barrelsgd/auth", () => ({
  isAuthApiError: (error: unknown) =>
    typeof error === "object" && error !== null && "status" in error,
}));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/app/(console)/roles/actions", () => ({
  createRoleAction: vi.fn(),
  updateRoleAction: vi.fn(),
  deleteRoleAction: vi.fn(),
  grantRoleByEmailAction: vi.fn(),
}));

const { default: RolesPage } = await import("./page");
const { RolesSection } = await import("@/components/roles/roles-section");

const PATTERN_NO_ROLES_YET = /No roles yet/u;
const PATTERN_CONSOLE_STAFF = /console-staff/u;

const ROW_PATTERN_0 = PATTERN_CONSOLE_STAFF;
const ROW_PATTERN_1 = PATTERN_NO_ROLES_YET;

const STAFF = {
  status: "staff",
  accessToken: "tok",
  email: "me@barrels.gd",
  name: "Me",
};

const ROLES = {
  count: 2,
  page: 1,
  size: 100,
  data: [
    {
      id: "3f2b8c1e-9a4d-4e7f-8b2a-1c2d3e4f5a6b",
      name: "console-staff",
      description: "Staff desk",
      permission_keys: ["moderation.organisers.read", "user.read.all"],
      holder_count: 3,
    },
    {
      id: "0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8",
      name: "console-admin",
      description: "",
      permission_keys: [],
      holder_count: 0,
    },
  ],
};

describe("roles page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gate.requireGate.mockResolvedValue(STAFF);
  });

  it("refuses a signed-in account that is not staff without loading roles", async () => {
    gate.requireGate.mockResolvedValue({
      status: "refused",
      email: "someone@example.com",
    });
    render(await RolesPage({ searchParams: Promise.resolve({}) }));
    expect(
      screen.getByRole("heading", { name: "Barrels staff only" })
    ).toBeTruthy();
    expect(api.listRoles).not.toHaveBeenCalled();
  });

  it("lists each role with its permission and holder counts", async () => {
    api.listRoles.mockResolvedValue(ROLES);
    render(await RolesSection({ accessToken: "tok" }));
    expect(screen.getByRole("link", { name: "console-staff" })).toBeTruthy();
    const row = screen.getByRole("row", { name: ROW_PATTERN_0 });
    expect(row.textContent).toContain("Staff desk");
    expect(row.textContent).toContain("2");
    expect(row.textContent).toContain("3");
    expect(screen.getByText("No holders")).toBeTruthy();
  });

  it("says so when there are no roles", async () => {
    api.listRoles.mockResolvedValue({ count: 0, page: 1, size: 100, data: [] });
    render(await RolesSection({ accessToken: "tok" }));
    expect(screen.getByText(ROW_PATTERN_1)).toBeTruthy();
  });

  it("shows a fixed message and reports a server fault when roles fail to load", async () => {
    api.listRoles.mockRejectedValue(
      Object.assign(new Error("api"), { status: 500, detail: "db down" })
    );
    render(await RolesSection({ accessToken: "tok" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "This could not be loaded. Reload the page to try again."
    );
    expect(report.reportError).toHaveBeenCalledOnce();
  });

  it("rethrows an unexpected error so error.tsx shows it", async () => {
    api.listRoles.mockRejectedValue(new TypeError("network"));
    await expect(RolesSection({ accessToken: "tok" })).rejects.toThrow(
      TypeError
    );
  });
});
