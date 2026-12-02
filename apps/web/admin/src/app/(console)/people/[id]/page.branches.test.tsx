import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getUser: vi.fn(),
  listPeople: vi.fn(),
  listRoleAssignments: vi.fn(),
  listRoles: vi.fn(),
}));
const gate = vi.hoisted(() => ({ requireGate: vi.fn() }));

vi.mock("@/lib/roles-api", () => api);
vi.mock("@/lib/staff-gate", () => gate);
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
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

const { default: PersonPage } = await import("./page");

const ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const USER = {
  id: ID,
  email: "ada@example.org",
  full_name: "",
  is_active: false,
  is_superuser: false,
  registration_pending: false,
};

function params(notice?: string) {
  return {
    params: Promise.resolve({ id: ID }),
    searchParams: Promise.resolve(notice ? { notice } : {}),
  };
}

function apiError(status: number) {
  return Object.assign(new Error("api"), { status, detail: "x" });
}

describe("person page, branches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gate.requireGate.mockResolvedValue({
      status: "staff",
      accessToken: "tok",
      email: "me@barrels.gd",
      name: "Me",
    });
    api.getUser.mockResolvedValue(USER);
    api.listRoles.mockResolvedValue({ count: 0, page: 1, size: 100, data: [] });
    api.listRoleAssignments.mockResolvedValue({ count: 0, data: [] });
    api.listPeople.mockResolvedValue({ count: 0, page: 1, size: 50, data: [] });
  });

  it("refuses a reader who is not staff", async () => {
    gate.requireGate.mockResolvedValue({ status: "refused", email: "x@y.z" });
    render(await PersonPage(params()));
    expect(
      screen.getByRole("heading", { name: "Barrels staff only" })
    ).toBeTruthy();
    expect(api.getUser).not.toHaveBeenCalled();
  });

  it("is not found when the account does not exist", async () => {
    api.getUser.mockRejectedValue(apiError(404));
    await expect(PersonPage(params())).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("shows a fixed message when the account cannot be read", async () => {
    api.getUser.mockRejectedValue(apiError(500));
    render(await PersonPage(params()));
    expect(screen.getByRole("alert").textContent).toBe(
      "This could not be loaded. Reload the page to try again."
    );
  });

  it("shows an inactive account's status and the notice from a redirect", async () => {
    render(await PersonPage(params("role-revoked")));
    expect(screen.getByText("Inactive", { exact: false })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Role revoked.");
    expect(screen.getByText("Not a member of any organisation.")).toBeTruthy();
  });

  it("names a pending account as pending approval", async () => {
    api.getUser.mockResolvedValue({
      ...USER,
      is_active: true,
      registration_pending: true,
    });
    render(await PersonPage(params()));
    expect(screen.getByText("Pending approval", { exact: false })).toBeTruthy();
  });

  it("lists the organisations the person belongs to", async () => {
    api.listPeople.mockResolvedValue({
      count: 1,
      page: 1,
      size: 50,
      data: [
        {
          id: ID,
          full_name: "",
          email: "ada@example.org",
          status: "active",
          is_superuser: false,
          organisations: [
            {
              organisation_id: "org-1",
              name: "Grenada Airports Authority",
              membership_role: "admin",
              membership_status: "active",
            },
          ],
          role_names: [],
          created_at: "2026-11-01T00:00:00Z",
          last_login_at: null,
        },
      ],
    });
    render(await PersonPage(params()));
    expect(
      screen.getByText("Grenada Airports Authority: admin (active)")
    ).toBeTruthy();
  });

  it("shows the organisations section as unavailable when the people search fails", async () => {
    api.listPeople.mockRejectedValue(apiError(500));
    render(await PersonPage(params()));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("shows the roles section as unavailable when the role list fails", async () => {
    api.listRoles.mockRejectedValue(apiError(500));
    render(await PersonPage(params()));
    expect(screen.getAllByRole("alert").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows the organisation roles section as unavailable when its list fails", async () => {
    api.listRoleAssignments.mockRejectedValue(apiError(500));
    render(await PersonPage(params()));
    expect(screen.getAllByRole("alert").length).toBeGreaterThanOrEqual(1);
  });
});
