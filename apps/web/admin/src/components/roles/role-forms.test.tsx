import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  createRoleAction: vi.fn(),
  updateRoleAction: vi.fn(),
  deleteRoleAction: vi.fn(),
  grantRoleByEmailAction: vi.fn(),
}));

vi.mock("@/app/(console)/roles/actions", () => actions);

const { RoleCreateForm, RoleDeleteForm, RoleEditForm } = await import(
  "./role-forms"
);
const { RoleHolders } = await import("./role-holders");

const ROLE_ID = "3f2b8c1e-9a4d-4e7f-8b2a-1c2d3e4f5a6b";

describe("role forms", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the refusal the create action returns", async () => {
    actions.createRoleAction.mockImplementation(async (previous: unknown) => ({
      ...(previous as object),
      attempt: 1,
      message: "Enter a name for the role.",
      notice: null,
      values: { description: "", name: "" },
    }));
    render(<RoleCreateForm />);
    const form = screen
      .getByRole("button", { name: "Create role" })
      .closest("form");
    if (!form) throw new Error("the create form is missing");
    fireEvent.submit(form);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(
        "Enter a name for the role."
      );
    });
  });

  it("shows a saved notice from the edit action", async () => {
    actions.updateRoleAction.mockImplementation(async (previous: unknown) => ({
      ...(previous as object),
      attempt: 1,
      message: null,
      notice: "Role saved.",
      values: { description: "", name: "console-staff" },
    }));
    render(
      <RoleEditForm
        initial={{ description: "", name: "console-staff" }}
        roleId={ROLE_ID}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe("Role saved.");
    });
    expect(screen.getByLabelText("Name")).toHaveProperty(
      "value",
      "console-staff"
    );
  });

  it("shows the API's message when delete is refused", async () => {
    actions.deleteRoleAction.mockImplementation(async (previous: unknown) => ({
      ...(previous as object),
      attempt: 1,
      message: "Role is still held by people",
      notice: null,
      values: { description: "", name: "" },
    }));
    render(<RoleDeleteForm roleId={ROLE_ID} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete role" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(
        "Role is still held by people"
      );
    });
  });
});

describe("RoleHolders", () => {
  it("says nobody holds the role when the count is zero", () => {
    render(<RoleHolders holderCount={0} roleId={ROLE_ID} />);
    expect(screen.getByText("Nobody holds this role yet.")).toBeTruthy();
  });

  it("gives the count with its plural when there are holders", () => {
    render(<RoleHolders holderCount={3} roleId={ROLE_ID} />);
    expect(
      screen.getByText("3 holders (plain links and organisation roles).")
    ).toBeTruthy();
  });
});
