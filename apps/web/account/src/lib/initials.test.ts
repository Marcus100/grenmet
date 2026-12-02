import { describe, expect, it } from "vitest";
import { initialsFor } from "./initials";

describe("initialsFor", () => {
  it("uses the first letters of the name, then the email", () => {
    expect(initialsFor("Ada Lovelace", "ada@example.com")).toBe("AL");
    expect(initialsFor("  ", "grace.hopper@example.com")).toBe("GH");
    expect(initialsFor(null, "linus@example.com")).toBe("L");
    expect(initialsFor("Mary-Anne Jones Smith", "x@y.z")).toBe("MA");
    expect(initialsFor(null, "")).toBe("?");
  });
});
