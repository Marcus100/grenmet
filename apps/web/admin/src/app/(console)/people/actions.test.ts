import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  grantRoleLink: vi.fn(),
  revokeRoleLink: vi.fn(),
  revokeRoleAssignment: vi.fn(),
  report: vi.fn(),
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
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));
vi.mock("@/lib/staff-gate", () => ({
  requireGate: async () => ({
    status: "staff",
    accessToken: "staff-token",
    email: "ops@example.org",
    name: "Ops",
  }),
}));
vi.mock("@/lib/roles-api", () => ({
  grantRoleLink: mocks.grantRoleLink,
  revokeRoleLink: mocks.revokeRoleLink,
  revokeRoleAssignment: mocks.revokeRoleAssignment,
}));

import { revokeAssignmentAction, setPersonRoleAction } from "./actions";

const USER_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ROLE_ID = "3f2b8c1e-9a4d-4e7f-8b2a-1c2d3e4f5a6b";
const ASSIGNMENT_ID = "0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function apiError(status: number, detail: string): Error {
  return Object.assign(new Error("api"), { status, detail });
}

describe("person role actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("grants a plain role link with the grant client", async () => {
    mocks.grantRoleLink.mockResolvedValue({ granted: true });
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: ROLE_ID, intent: "grant" })
      )
    ).rejects.toThrow(`NEXT_REDIRECT /people/${USER_ID}?notice=role-granted`);
    expect(mocks.grantRoleLink).toHaveBeenCalledWith(
      "staff-token",
      USER_ID,
      ROLE_ID
    );
    expect(mocks.revokeRoleLink).not.toHaveBeenCalled();
  });

  it("revokes a plain role link with the revoke client", async () => {
    mocks.revokeRoleLink.mockResolvedValue({ granted: false });
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: ROLE_ID, intent: "revoke" })
      )
    ).rejects.toThrow(`NEXT_REDIRECT /people/${USER_ID}?notice=role-revoked`);
    expect(mocks.revokeRoleLink).toHaveBeenCalledWith(
      "staff-token",
      USER_ID,
      ROLE_ID
    );
    expect(mocks.grantRoleLink).not.toHaveBeenCalled();
  });

  it("sends a 403 step_up_required back as the step-up notice", async () => {
    mocks.grantRoleLink.mockRejectedValue(
      apiError(403, "Needs a fresh code (step_up_required)")
    );
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: ROLE_ID, intent: "grant" })
      )
    ).rejects.toThrow(`NEXT_REDIRECT /people/${USER_ID}?notice=step-up`);
  });

  it("refuses an unknown intent without calling the API", async () => {
    await expect(
      setPersonRoleAction(
        form({ user_id: USER_ID, role_id: ROLE_ID, intent: "delete" })
      )
    ).rejects.toThrow("notice=failed");
    expect(mocks.grantRoleLink).not.toHaveBeenCalled();
    expect(mocks.revokeRoleLink).not.toHaveBeenCalled();
  });

  it("revokes an organisation assignment with the assignment client", async () => {
    mocks.revokeRoleAssignment.mockResolvedValue(undefined);
    await expect(
      revokeAssignmentAction(
        form({ user_id: USER_ID, assignment_id: ASSIGNMENT_ID })
      )
    ).rejects.toThrow(
      `NEXT_REDIRECT /people/${USER_ID}?notice=assignment-revoked`
    );
    expect(mocks.revokeRoleAssignment).toHaveBeenCalledWith(
      "staff-token",
      ASSIGNMENT_ID
    );
  });
});
