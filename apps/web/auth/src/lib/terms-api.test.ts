import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const authApiFetch = vi.hoisted(() => vi.fn());
vi.mock("@barrelsgd/auth/server", () => ({ authApiFetch }));
vi.mock("@/lib/auth-config", () => ({ getAuthConfig: () => ({}) }));
const reportError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/report-error", () => ({ reportError }));

import { AuthApiError } from "@barrelsgd/auth";
import type { Route } from "next";
import { PRIVACY_VERSION, TERMS_VERSION } from "./terms";
import { acceptTerms, agreeDestination } from "./terms-api";

afterEach(() => vi.resetAllMocks());

describe("agreeDestination", () => {
  it("sends an account that has not agreed to the Agree screen, keeping returnTo", async () => {
    authApiFetch.mockResolvedValueOnce({ needs_acceptance: true });
    const destination = await agreeDestination(
      "token",
      "/continue?app=events&state=s" as Route
    );
    expect(destination).toBe(
      `/agree?returnTo=${encodeURIComponent("/continue?app=events&state=s")}`
    );
  });

  it("lets an account that already agreed straight through", async () => {
    authApiFetch.mockResolvedValueOnce({ needs_acceptance: false });
    expect(await agreeDestination("token", null)).toBeNull();
  });

  it("never blocks a sign-in because the check failed", async () => {
    authApiFetch.mockRejectedValueOnce(new Error("down"));
    expect(await agreeDestination("token", null)).toBeNull();
    expect(reportError).toHaveBeenCalled();
    authApiFetch.mockRejectedValueOnce(new AuthApiError(404, "Not found"));
    expect(await agreeDestination("token", null)).toBeNull();
  });
});

describe("acceptTerms", () => {
  it("posts the versions this build shows", async () => {
    authApiFetch.mockResolvedValueOnce({ needs_acceptance: false });
    await acceptTerms("token");
    expect(authApiFetch.mock.calls[0]?.[1]).toBe("/auth/users/me/terms");
    expect(authApiFetch.mock.calls[0]?.[3]).toEqual({
      accessToken: "token",
      body: { privacy_version: PRIVACY_VERSION, terms_version: TERMS_VERSION },
      method: "POST",
    });
  });
});
