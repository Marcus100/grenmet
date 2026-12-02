import { describe, expect, it } from "vitest";
import { DELETE_CONFIRMATION, isDeleteConfirmed } from "./delete-account";

describe("isDeleteConfirmed", () => {
  it("accepts only the exact word, ignoring surrounding spaces", () => {
    expect(isDeleteConfirmed(DELETE_CONFIRMATION)).toBe(true);
    expect(isDeleteConfirmed("  DELETE ")).toBe(true);
    expect(isDeleteConfirmed("delete")).toBe(false);
    expect(isDeleteConfirmed("DELETE it")).toBe(false);
    expect(isDeleteConfirmed("")).toBe(false);
  });
});
