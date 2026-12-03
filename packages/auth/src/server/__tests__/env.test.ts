import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: () => Promise.resolve(new Headers()),
  cookies: () =>
    Promise.resolve({ get: () => undefined, set: () => undefined }),
}));

import { NextResponse } from "next/server";
import { writeSessionCookieOnResponse } from "../auth-api-fetch";
import { isProductionRuntime } from "../env";

const SECURE_FLAG = /;\s*secure/iu;

const config = {
  appName: "test",
  authApiBaseUrl: "http://auth.test",
  authApiPrefix: "/api/v1",
  authAppUrl: "http://app.test",
  sessionCookieName: "grenmet_session",
};

function sessionCookieHeader(): string {
  const response = NextResponse.json({});
  writeSessionCookieOnResponse(
    config,
    response,
    "session-token",
    "2030-01-01T00:00:00Z"
  );
  return response.headers.get("set-cookie") ?? "";
}

afterEach(() => vi.unstubAllEnvs());

describe("isProductionRuntime", () => {
  it("is true only when NODE_ENV is production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(isProductionRuntime()).toBe(true);
    vi.stubEnv("NODE_ENV", "development");
    expect(isProductionRuntime()).toBe(false);
    vi.stubEnv("NODE_ENV", "test");
    expect(isProductionRuntime()).toBe(false);
  });

  it("makes the session cookie Secure in production only", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookieHeader()).toMatch(SECURE_FLAG);
    vi.stubEnv("NODE_ENV", "development");
    expect(sessionCookieHeader()).not.toMatch(SECURE_FLAG);
  });
});
