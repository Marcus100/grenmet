import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(console)/people/actions", () => ({
  revokeAssignmentAction: vi.fn(),
  setPersonRoleAction: vi.fn(),
}));

const { PersonAssignments, PersonRoles } = await import("./person-panels");

const USER_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const STAFF_ID = "3f2b8c1e-9a4d-4e7f-8b2a-1c2d3e4f5a6b";
const ADMIN_ID = "0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8";

const ROLES = [
  {
    id: STAFF_ID,
    name: "console-staff",
    description: "",
    permission_keys: [],
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    holder_count: 1,
  },
  {
    id: ADMIN_ID,
    name: "console-admin",
    description: "",
    permission_keys: [],
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    holder_count: 0,
  },
];

describe("PersonRoles", () => {
  it("says so when no roles exist", () => {
    render(
      <PersonRoles
        assignedRoleIds={new Set()}
        heldNames={new Set()}
        roles={[]}
        userId={USER_ID}
      />
    );
    expect(
      screen.getByText("No roles exist yet", { exact: false })
    ).toBeTruthy();
  });

  it("shows Unknown and no button when the person could not be matched", () => {
    render(
      <PersonRoles
        assignedRoleIds={new Set()}
        heldNames={undefined}
        roles={ROLES}
        userId={USER_ID}
      />
    );
    expect(screen.getAllByText("Unknown")).toHaveLength(2);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("offers a plain-link revoke for a held role and a grant for one not held", () => {
    render(
      <PersonRoles
        assignedRoleIds={new Set()}
        heldNames={new Set(["console-staff"])}
        roles={ROLES}
        userId={USER_ID}
      />
    );
    expect(screen.getByText("Held (plain link)")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Revoke plain link to console-staff" })
    ).toBeTruthy();
    expect(screen.getByText("Not held")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Grant console-admin" })
    ).toBeTruthy();
  });

  it("does not offer a plain-link change for a role an organisation holds", () => {
    render(
      <PersonRoles
        assignedRoleIds={new Set([STAFF_ID])}
        heldNames={new Set(["console-staff"])}
        roles={ROLES}
        userId={USER_ID}
      />
    );
    expect(screen.getByText("Through an organisation")).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: "Revoke plain link to console-staff",
      })
    ).toBeNull();
    expect(screen.getByText("Revoke it in Organisation roles")).toBeTruthy();
  });
});

describe("PersonAssignments", () => {
  it("says so when there are no organisation roles", () => {
    render(
      <PersonAssignments
        assignments={[]}
        organisationNames={new Map()}
        roleNames={new Map()}
        userId={USER_ID}
      />
    );
    expect(
      screen.getByText("No organisation roles", { exact: false })
    ).toBeTruthy();
  });

  it("labels each assignment with its organisation and offers revoke only for live ones", () => {
    render(
      <PersonAssignments
        assignments={[
          {
            id: "a1",
            role_id: STAFF_ID,
            user_id: USER_ID,
            organisation_id: "org-1",
            effective_from: "2026-11-01T00:00:00Z",
            created_at: "2026-11-01T00:00:00Z",
            updated_at: "2026-11-01T00:00:00Z",
            is_effective: true,
          },
          {
            id: "a2",
            role_id: ADMIN_ID,
            user_id: USER_ID,
            organisation_id: "org-2",
            effective_from: "2026-11-01T00:00:00Z",
            created_at: "2026-11-01T00:00:00Z",
            updated_at: "2026-11-01T00:00:00Z",
            is_effective: false,
          },
        ]}
        organisationNames={new Map([["org-1", "Grenada Airports Authority"]])}
        roleNames={new Map([[STAFF_ID, "console-staff"]])}
        userId={USER_ID}
      />
    );
    expect(screen.getByText("Grenada Airports Authority")).toBeTruthy();
    // An unnamed organisation shows its id; an unknown role shows a fixed label.
    expect(screen.getByText("org-2")).toBeTruthy();
    expect(screen.getByText("Unknown role")).toBeTruthy();
    expect(screen.getByText("Ended")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Revoke" })).toHaveLength(1);
  });
});
