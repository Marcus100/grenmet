import { describe, expect, it } from "vitest";
import { signInPath } from "./sign-in-path";

describe("signInPath", () => {
  it("keeps a local path and its query string", () => {
    expect(signInPath("/organisations/accept?token=abc_DEF-1234567890")).toBe(
      "/signin?returnTo=%2Forganisations%2Faccept%3Ftoken%3Dabc_DEF-1234567890"
    );
  });

  it("marks an expired session before the return path", () => {
    expect(signInPath("/rewards", { expired: true })).toBe(
      "/signin?sign_in=expired&returnTo=%2Frewards"
    );
  });

  it.each([
    "https://evil.example/path",
    "//evil.example/path",
    "organisations",
    "",
  ])("falls back for %j", (value) => {
    expect(signInPath(value, { fallback: "/organisations" })).toBe(
      "/signin?returnTo=%2Forganisations"
    );
  });
});
