import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createRole: vi.fn(),
  updateRole: vi.fn(),
  deleteRole: vi.fn(),
  grantRoleLink: vi.fn(),
  listPeople: vi.fn(),
  report: vi.fn(),
  revalidate: vi.fn(),
  requireGate: vi.fn(),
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
vi.mock("@/lib/staff-gate", () => ({ requireGate: mocks.requireGate }));
vi.mock("@/lib/roles-api", () => ({
  createRole: mocks.createRole,
  updateRole: mocks.updateRole,
  deleteRole: mocks.deleteRole,
  grantRoleLink: mocks.grantRoleLink,
  listPeople: mocks.listPeople,
}));

import { emptyRoleState } from "@/lib/roles-form";
import { STEP_UP_PROBLEM_TEXT } from "@/lib/step-up";
import {
  createRoleAction,
  deleteRoleAction,
  grantRoleByEmailAction,
  updateRoleAction,
} from "./actions";

const ROLE_ID = "3f2b8c1e-9a4d-4e7f-8b2a-1c2d3e4f5a6b";
const PERSON_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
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

describe("role actions, branches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireGate.mockResolvedValue(STAFF);
  });

  it("sends a signed-out or refused reader away before any write", async () => {
    mocks.requireGate.mockResolvedValue({ status: "refused", email: "x@y.z" });
    await expect(
      createRoleAction(emptyRoleState(), form({ name: "x" }))
    ).rejects.toThrow("NEXT_REDIRECT /");
    expect(mocks.createRole).not.toHaveBeenCalled();
  });

  it("refuses an invalid create without calling the API", async () => {
    const state = await createRoleAction(emptyRoleState(), form({ name: "" }));
    expect(state.message).toBe("Enter a name for the role.");
    expect(mocks.createRole).not.toHaveBeenCalled();
  });

  it("shows the API's message for a refused create", async () => {
    mocks.createRole.mockRejectedValue(apiError(400, "Role name already used"));
    const state = await createRoleAction(
      emptyRoleState(),
      form({ name: "console-staff" })
    );
    expect(state.message).toBe("Role name already used");
  });

  it("refuses an update when the role id is not a uuid", async () => {
    const state = await updateRoleAction(
      emptyRoleState(),
      form({ role_id: "nope", name: "x" })
    );
    expect(state.message).toBe("That role could not be found.");
    expect(mocks.updateRole).not.toHaveBeenCalled();
  });

  it("refuses an invalid update without calling the API", async () => {
    const state = await updateRoleAction(
      emptyRoleState(),
      form({ role_id: ROLE_ID, name: "" })
    );
    expect(state.message).toBe("Enter a name for the role.");
    expect(mocks.updateRole).not.toHaveBeenCalled();
  });

  it("shows the step-up message for a refused update", async () => {
    mocks.updateRole.mockRejectedValue(
      apiError(403, "Needs a code", "step_up_required")
    );
    const state = await updateRoleAction(
      emptyRoleState(),
      form({ role_id: ROLE_ID, name: "renamed" })
    );
    expect(state.message).toBe(STEP_UP_PROBLEM_TEXT);
    expect(state.stepUp).toBe(true);
  });

  it("saves a valid update and says so", async () => {
    mocks.updateRole.mockResolvedValue({});
    const state = await updateRoleAction(
      emptyRoleState(),
      form({ role_id: ROLE_ID, name: "renamed", description: "d" })
    );
    expect(state.notice).toBe("Role saved.");
    expect(state.message).toBeNull();
    expect(mocks.updateRole).toHaveBeenCalledWith("staff-token", ROLE_ID, {
      name: "renamed",
      description: "d",
    });
  });

  it("refuses a delete when the role id is not a uuid", async () => {
    const state = await deleteRoleAction(
      emptyRoleState(),
      form({ role_id: "x" })
    );
    expect(state.message).toBe("That role could not be found.");
    expect(mocks.deleteRole).not.toHaveBeenCalled();
  });

  it("shows the API's message when a held role cannot be deleted", async () => {
    mocks.deleteRole.mockRejectedValue(
      apiError(400, "Role is still held by people")
    );
    const state = await deleteRoleAction(
      emptyRoleState(),
      form({ role_id: ROLE_ID })
    );
    expect(state.message).toBe("Role is still held by people");
  });

  it("deletes a role and returns to the list with a notice", async () => {
    mocks.deleteRole.mockResolvedValue(undefined);
    await expect(
      deleteRoleAction(emptyRoleState(), form({ role_id: ROLE_ID }))
    ).rejects.toThrow("NEXT_REDIRECT /roles?notice=role-deleted");
  });

  it("sends a grant back to the role when the email is not a valid address shape", async () => {
    mocks.listPeople.mockResolvedValue({ data: [], count: 0 });
    await expect(
      grantRoleByEmailAction(form({ role_id: ROLE_ID, email: "" }))
    ).rejects.toThrow(
      `NEXT_REDIRECT /roles/${ROLE_ID}?notice=person-not-found`
    );
  });

  it("sends a grant with a bad role id back to the roles list", async () => {
    await expect(
      grantRoleByEmailAction(form({ role_id: "bad", email: "a@b.c" }))
    ).rejects.toThrow("NEXT_REDIRECT /roles?notice=not-found");
    expect(mocks.listPeople).not.toHaveBeenCalled();
  });

  it("reports a failed person lookup with its notice code", async () => {
    mocks.listPeople.mockRejectedValue(apiError(503, "down"));
    await expect(
      grantRoleByEmailAction(form({ role_id: ROLE_ID, email: "a@b.c" }))
    ).rejects.toThrow(`NEXT_REDIRECT /roles/${ROLE_ID}?notice=failed`);
    expect(mocks.report).toHaveBeenCalledOnce();
  });

  it("sends a refused grant back with the step-up notice", async () => {
    mocks.listPeople.mockResolvedValue({
      data: [{ id: PERSON_ID, email: "a@b.c" }],
      count: 1,
    });
    mocks.grantRoleLink.mockRejectedValue(
      apiError(403, "Needs a code", "step_up_required")
    );
    await expect(
      grantRoleByEmailAction(form({ role_id: ROLE_ID, email: "a@b.c" }))
    ).rejects.toThrow(
      `NEXT_REDIRECT /roles/${ROLE_ID}?notice=step-up-required`
    );
  });
});
