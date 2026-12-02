import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createRole: vi.fn(),
  updateRole: vi.fn(),
  deleteRole: vi.fn(),
  grantRoleLink: vi.fn(),
  listPeople: vi.fn(),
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

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function apiError(status: number, detail: string, code?: string): Error {
  return Object.assign(new Error("api"), { status, detail, code });
}

describe("role actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a role and sends the reader to its page", async () => {
    mocks.createRole.mockResolvedValue({ id: ROLE_ID });
    await expect(
      createRoleAction(
        emptyRoleState(),
        form({ name: "console-staff", description: "Staff" })
      )
    ).rejects.toThrow(`NEXT_REDIRECT /roles/${ROLE_ID}?notice=role-created`);
    expect(mocks.createRole).toHaveBeenCalledWith("staff-token", {
      name: "console-staff",
      description: "Staff",
    });
  });

  it("shows the step-up message when a rename needs a fresh code", async () => {
    mocks.updateRole.mockRejectedValue(
      apiError(403, "Needs a fresh code", "step_up_required")
    );
    const state = await updateRoleAction(
      emptyRoleState(),
      form({ role_id: ROLE_ID, name: "renamed", description: "" })
    );
    expect(state.message).toBe(STEP_UP_PROBLEM_TEXT);
    expect(state.stepUp).toBe(true);
    expect(state.values.name).toBe("renamed");
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("shows the API's message when a role still held is not deleted", async () => {
    mocks.deleteRole.mockRejectedValue(
      apiError(400, "Role is still held by people")
    );
    const state = await deleteRoleAction(
      emptyRoleState(),
      form({ role_id: ROLE_ID })
    );
    expect(state.message).toBe("Role is still held by people");
  });

  it("grants by exact email through the plain role link client", async () => {
    mocks.listPeople.mockResolvedValue({
      data: [{ id: PERSON_ID, email: "ada@example.org" }],
      count: 1,
    });
    mocks.grantRoleLink.mockResolvedValue({ granted: true });
    await expect(
      grantRoleByEmailAction(
        form({ role_id: ROLE_ID, email: "Ada@Example.org" })
      )
    ).rejects.toThrow(`NEXT_REDIRECT /roles/${ROLE_ID}?notice=role-granted`);
    expect(mocks.grantRoleLink).toHaveBeenCalledWith(
      "staff-token",
      PERSON_ID,
      ROLE_ID
    );
  });

  it("does not grant when no person has that exact email", async () => {
    mocks.listPeople.mockResolvedValue({ data: [], count: 0 });
    await expect(
      grantRoleByEmailAction(
        form({ role_id: ROLE_ID, email: "nobody@example.org" })
      )
    ).rejects.toThrow("notice=person-not-found");
    expect(mocks.grantRoleLink).not.toHaveBeenCalled();
  });

  it("reports a 500 from the API and shows a fixed message", async () => {
    mocks.createRole.mockRejectedValue(apiError(500, "boom"));
    const state = await createRoleAction(
      emptyRoleState(),
      form({ name: "x", description: "" })
    );
    expect(state.message).toBe("The change was not made. Try again.");
    expect(mocks.report).toHaveBeenCalledOnce();
  });
});
