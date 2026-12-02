import { describe, expect, it } from "vitest";
import { groupPermissions } from "./permissions";

describe("groupPermissions", () => {
  it("groups by the first segment, sorted", () => {
    expect(
      groupPermissions([
        "roster.view",
        "hr.leave.approve",
        "hr.employment.manage",
      ])
    ).toEqual([
      ["hr", ["hr.employment.manage", "hr.leave.approve"]],
      ["roster", ["roster.view"]],
    ]);
  });
});
