import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ readRole: vi.fn() }));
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
vi.mock("@/app/(console)/roles/actions", () => ({
  createRoleAction: vi.fn(),
  updateRoleAction: vi.fn(),
  deleteRoleAction: vi.fn(),
  grantRoleByEmailAction: vi.fn(),
}));

const { default: RolePage } = await import("./page");

const ID = "3f2b8c1e-9a4d-4e7f-8b2a-1c2d3e4f5a6b";
const STAFF = {
  status: "staff",
  accessToken: "tok",
  email: "me@barrels.gd",
  name: "Me",
};

function params(id: string, notice?: string) {
  return {
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve(notice ? { notice } : {}),
  };
}

describe("role detail page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gate.requireGate.mockResolvedValue(STAFF);
    api.readRole.mockResolvedValue({
      id: ID,
      name: "console-staff",
      description: "",
      permission_keys: ["user.read.all"],
      holder_count: 2,
    });
  });

  it("refuses a reader who is not staff", async () => {
    gate.requireGate.mockResolvedValue({ status: "refused", email: "x@y.z" });
    render(await RolePage(params(ID)));
    expect(
      screen.getByRole("heading", { name: "Barrels staff only" })
    ).toBeTruthy();
    expect(api.readRole).not.toHaveBeenCalled();
  });

  it("is not found for an id that is not a uuid", async () => {
    await expect(RolePage(params("nope"))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(api.readRole).not.toHaveBeenCalled();
  });

  it("shows the role's permissions, holder count and edit and delete sections", async () => {
    render(await RolePage(params(ID)));
    expect(screen.getByRole("heading", { name: "console-staff" })).toBeTruthy();
    expect(screen.getByText("user.read.all")).toBeTruthy();
    expect(screen.getByText("No description.")).toBeTruthy();
    expect(
      screen.getByText("2 holders (plain links and organisation roles).")
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save role" })).toBeTruthy();
  });

  it("says a role with no permissions grants none", async () => {
    api.readRole.mockResolvedValue({
      id: ID,
      name: "console-admin",
      description: "Admin",
      permission_keys: [],
      holder_count: 1,
    });
    render(await RolePage(params(ID)));
    expect(screen.getByText("This role grants no permissions.")).toBeTruthy();
    expect(
      screen.getByText("1 holder (plain links and organisation roles).")
    ).toBeTruthy();
  });

  it("shows the notice a redirect carries", async () => {
    render(await RolePage(params(ID, "role-saved")));
    expect(screen.getByRole("status").textContent).toBe("Role saved.");
  });

  it("is not found when the role does not exist", async () => {
    api.readRole.mockRejectedValue(
      Object.assign(new Error("api"), { status: 404, detail: "x" })
    );
    await expect(RolePage(params(ID))).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("shows a fixed message when the role cannot be read", async () => {
    api.readRole.mockRejectedValue(
      Object.assign(new Error("api"), { status: 500, detail: "x" })
    );
    render(await RolePage(params(ID)));
    expect(screen.getByRole("alert").textContent).toBe(
      "This could not be loaded. Reload the page to try again."
    );
  });
});
