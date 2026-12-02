import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  grantRoleLink: vi.fn(),
  listPeople: vi.fn(),
  listRoleAssignments: vi.fn(),
  readRole: vi.fn(),
  revokeRoleLink: vi.fn(),
  revokeRoleAssignment: vi.fn(),
  requireGate: vi.fn(),
  revalidate: vi.fn(),
}));

vi.mock("@barrelsgd/auth", () => ({
  isAuthApiError: (error: unknown) =>
    typeof error === "object" && error !== null && "status" in error,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/staff-gate", () => ({ requireGate: mocks.requireGate }));
vi.mock("@/lib/roles-api", () => ({
  getUser: mocks.getUser,
  grantRoleLink: mocks.grantRoleLink,
  listPeople: mocks.listPeople,
  listRoleAssignments: mocks.listRoleAssignments,
  readRole: mocks.readRole,
  revokeRoleLink: mocks.revokeRoleLink,
  revokeRoleAssignment: mocks.revokeRoleAssignment,
}));

import { revokeAssignmentAction, setPersonRoleAction } from "./actions";

const USER_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ROLE_ID = "3f2b8c1e-9a4d-4e7f-8b2a-1c2d3e4f5a6b";
const ASSIGNMENT_ID = "0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8";
const STAFF = {
  status: "staff",
  accessToken: "staff-token",
  email: "ops@example.org",
  name: "Ops",
};

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function apiError(status: number, detail: string, code?: string): Error {
  return Object.assign(new Error("api"), { status, detail, code });
}

describe("person role actions, branches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireGate.mockResolvedValue(STAFF);
    mocks.getUser.mockResolvedValue({ email: "ada@example.org" });
    mocks.readRole.mockResolvedValue({ id: ROLE_ID, name: "console-staff" });
    mocks.listRoleAssignments.mockResolvedValue({ count: 0, data: [] });
    mocks.listPeople.mockResolvedValue({
      count: 1,
      data: [{ email: "ada@example.org", role_names: [] }],
    });
  });

  it("sends a refused reader away before any write", async () => {
    mocks.requireGate.mockResolvedValue({ status: "refused", email: "x@y.z" });
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: ROLE_ID, intent: "grant" })
      )
    ).rejects.toThrow("NEXT_REDIRECT /");
    expect(mocks.grantRoleLink).not.toHaveBeenCalled();
  });

  it("sends a bad person id to the people list", async () => {
    await expect(
      setPersonRoleAction(
        form({ user_id: "x", role_id: ROLE_ID, intent: "grant" })
      )
    ).rejects.toThrow("NEXT_REDIRECT /people?notice=not-found");
  });

  it("refuses a bad role id with the failed notice", async () => {
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: "x", intent: "grant" })
      )
    ).rejects.toThrow(`NEXT_REDIRECT /people/${USER_ID}?notice=failed`);
    expect(mocks.grantRoleLink).not.toHaveBeenCalled();
  });

  it("sends a refused revoke back with its notice and does not read back", async () => {
    mocks.revokeRoleLink.mockRejectedValue(apiError(404, "gone"));
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: ROLE_ID, intent: "revoke" })
      )
    ).rejects.toThrow(`NEXT_REDIRECT /people/${USER_ID}?notice=not-found`);
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it("reports the revoke still held when the person reads back with the role", async () => {
    mocks.revokeRoleLink.mockResolvedValue({ granted: false });
    mocks.listPeople.mockResolvedValue({
      count: 1,
      data: [{ email: "ada@example.org", role_names: ["console-staff"] }],
    });
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: ROLE_ID, intent: "revoke" })
      )
    ).rejects.toThrow(
      `NEXT_REDIRECT /people/${USER_ID}?notice=role-still-held`
    );
  });

  it("reports unverified when the read-back fails with an API error", async () => {
    mocks.revokeRoleLink.mockResolvedValue({ granted: false });
    mocks.getUser.mockRejectedValue(apiError(503, "down"));
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: ROLE_ID, intent: "revoke" })
      )
    ).rejects.toThrow(
      `NEXT_REDIRECT /people/${USER_ID}?notice=role-unverified`
    );
  });

  it("rethrows a read-back error that is not an API answer", async () => {
    mocks.revokeRoleLink.mockResolvedValue({ granted: false });
    mocks.getUser.mockRejectedValue(new TypeError("network"));
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: ROLE_ID, intent: "revoke" })
      )
    ).rejects.toThrow(TypeError);
  });

  it("refuses an assignment revoke with a bad person id", async () => {
    await expect(
      revokeAssignmentAction(
        form({ user_id: "x", assignment_id: ASSIGNMENT_ID })
      )
    ).rejects.toThrow("NEXT_REDIRECT /people?notice=not-found");
  });

  it("refuses an assignment revoke with a bad assignment id", async () => {
    await expect(
      revokeAssignmentAction(form({ user_id: USER_ID, assignment_id: "x" }))
    ).rejects.toThrow(`NEXT_REDIRECT /people/${USER_ID}?notice=not-found`);
    expect(mocks.revokeRoleAssignment).not.toHaveBeenCalled();
  });

  it("sends a refused assignment revoke back with its notice", async () => {
    mocks.revokeRoleAssignment.mockRejectedValue(
      apiError(403, "Needs a code", "step_up_required")
    );
    await expect(
      revokeAssignmentAction(
        form({
          user_id: USER_ID,
          assignment_id: ASSIGNMENT_ID,
          role_id: ROLE_ID,
        })
      )
    ).rejects.toThrow(
      `NEXT_REDIRECT /people/${USER_ID}?notice=step-up-required`
    );
  });

  it("reports unverified when the assignment's role id is missing", async () => {
    mocks.revokeRoleAssignment.mockResolvedValue(undefined);
    await expect(
      revokeAssignmentAction(
        form({ user_id: USER_ID, assignment_id: ASSIGNMENT_ID })
      )
    ).rejects.toThrow(
      `NEXT_REDIRECT /people/${USER_ID}?notice=role-unverified`
    );
  });

  it("reports still held when another live assignment holds the role", async () => {
    mocks.revokeRoleAssignment.mockResolvedValue(undefined);
    mocks.listRoleAssignments.mockResolvedValue({
      count: 1,
      data: [{ id: "a", is_effective: true, role_id: ROLE_ID }],
    });
    await expect(
      revokeAssignmentAction(
        form({
          user_id: USER_ID,
          assignment_id: ASSIGNMENT_ID,
          role_id: ROLE_ID,
        })
      )
    ).rejects.toThrow(
      `NEXT_REDIRECT /people/${USER_ID}?notice=role-still-held`
    );
  });
});
