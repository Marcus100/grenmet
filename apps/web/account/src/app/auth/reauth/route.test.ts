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

function request(returnTo?: string): Request {
  const body = new URLSearchParams();
  if (returnTo !== undefined) body.set("returnTo", returnTo);
  return new Request(
    "https://account.barrels.test/auth/reauth?returnTo=/evil",
    {
      body,
      method: "POST",
    }
  );
}

function returnPathOf(response: Response): string | null {
  const location = new URL(response.headers.get("location") ?? "");
  return location.searchParams.get("returnTo");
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

  it("still restarts sign-in when ending the sessions fails", async () => {
    mocks.logoutAll.mockRejectedValue(new Error("already revoked"));
    const response = await POST(request());
    expect(response.status).toBe(303);
    expect(mocks.report).toHaveBeenCalledWith(
      expect.any(Error),
      "account-reauth"
    );
    expect(mocks.clear).toHaveBeenCalledTimes(1);
  });

  it.each(["/notifications", "/security", "/delete-account"])(
    "comes back to %s, a page that may ask for a fresh sign-in",
    async (path) => {
      // Staff whose session lacks the authenticator check (#2366): every
      // session ends, so the next sign-in asks for the authenticator again.
      const response = await POST(request(path));
      expect(response.status).toBe(303);
      expect(returnPathOf(response)).toBe(path);
      expect(mocks.logoutAll).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    "/evil",
    "https://evil.test/notifications",
    "//evil.test",
    "/notifications/../security?x=1",
    "",
  ])("ignores %j and goes back to the delete page", async (path) => {
    const response = await POST(request(path));
    expect(returnPathOf(response)).toBe("/delete-account");
  });

  it("skips the API when there is no cookie", async () => {
    mocks.read.mockResolvedValue(null);
    const response = await POST(request());
    expect(response.status).toBe(303);
    expect(mocks.logoutAll).not.toHaveBeenCalled();
  });
});
