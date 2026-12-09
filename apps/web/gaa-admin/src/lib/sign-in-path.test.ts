import { describe, expect, it, vi } from "vitest";
import { signInPath } from "./sign-in-path";

vi.mock("server-only", () => ({}));

describe("signInPath", () => {
  it("returns the person to the page they were on", () => {
    expect(signInPath("/hr/leave?week=3")).toBe(
      "/signin?returnTo=%2Fhr%2Fleave%3Fweek%3D3"
    );
  });

  it("falls back to plain sign-in without a page or for the home page", () => {
    expect(signInPath(null)).toBe("/signin");
    expect(signInPath("/")).toBe("/signin");
  });

  it("never keeps an address that leaves the site", () => {
    expect(signInPath("https://evil.example/x")).toBe("/signin");
    expect(signInPath("//evil.example/x")).toBe("/signin");
  });
});
