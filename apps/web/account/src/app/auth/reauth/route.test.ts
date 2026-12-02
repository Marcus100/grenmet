import { AuthApiError } from "@barrelsgd/auth";
import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  clear: vi.fn(),
  logoutAll: vi.fn(),
  read: vi.fn(),
  report: vi.fn(),
  sameOrigin: vi.fn(),
}));

vi.mock("@barrelsgd/auth/server", () => ({
  clearSessionCookieOnResponse: mocks.clear,
  logoutAllSessions: mocks.logoutAll,
  readSessionCookie: mocks.read,
}));
vi.mock("@/lib/auth-config", () => ({
  getAuthConfig: () => ({ sessionCookieName: "account_session" }),
}));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));
vi.mock("@/lib/request-guards", () => ({ isSameOrigin: mocks.sameOrigin }));

import { POST } from "./route";

function request(): Request {
  return new Request(
    "https://account.barrels.test/auth/reauth?returnTo=/evil",
    {
      method: "POST",
    }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue("session-token");
  mocks.logoutAll.mockResolvedValue(undefined);
  mocks.sameOrigin.mockReturnValue(true);
});

describe("POST /auth/reauth", () => {
  it("refuses a request from another origin and changes nothing", async () => {
    mocks.sameOrigin.mockReturnValue(false);
    const response = await POST(request());
    expect(response.status).toBe(403);
    expect(mocks.logoutAll).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it("ends every session, clears the cookie and restarts sign-in for the delete page", async () => {
    const response = await POST(request());
    expect(response.status).toBe(303);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/auth/start");
    // A fixed return path: the request's own query is ignored.
    expect(location.searchParams.get("returnTo")).toBe("/delete-account");
    expect(mocks.logoutAll).toHaveBeenCalledWith(
      expect.anything(),
      "session-token"
    );
    expect(mocks.clear).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(NextResponse)
    );
  });

  it("still restarts sign-in when the session has already ended", async () => {
    mocks.logoutAll.mockRejectedValue(
      new AuthApiError(401, "Invalid or expired session")
    );
    const response = await POST(request());
    expect(response.status).toBe(303);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/auth/start");
    expect(mocks.report).not.toHaveBeenCalled();
    expect(mocks.clear).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a server error", new AuthApiError(503, "Service unavailable")],
    ["a network failure", new TypeError("fetch failed")],
  ])(
    "keeps the session and goes back to the delete page after %s",
    async (_label, error) => {
      // Restarting sign-in here would hand the same old auth.barrels.gd sign-in
      // back and loop (#2365): stay signed in and say what happened.
      mocks.logoutAll.mockRejectedValue(error);
      const response = await POST(request());
      expect(response.status).toBe(303);
      const location = new URL(response.headers.get("location") ?? "");
      expect(location.pathname).toBe("/delete-account");
      expect(location.searchParams.get("notice")).toBe("sign-out-failed");
      expect(mocks.clear).not.toHaveBeenCalled();
      expect(mocks.report).toHaveBeenCalledWith(error, "account-reauth");
    }
  );

  it("skips the API when there is no cookie", async () => {
    mocks.read.mockResolvedValue(null);
    const response = await POST(request());
    expect(response.status).toBe(303);
    expect(mocks.logoutAll).not.toHaveBeenCalled();
  });
});
