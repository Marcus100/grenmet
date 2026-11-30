import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET as startRoute } from "@/app/auth/start/route";
import { env } from "@/lib/env";
import { proxy } from "@/proxy";

// startAppSignIn is server-only; the proxy test runs in node, not the RSC layer.
vi.mock("server-only", () => ({}));

function call(path: string, cookie?: string) {
  return proxy(
    new NextRequest(`http://localhost:3012${path}`, {
      headers: cookie ? { cookie } : {},
    })
  );
}

const STATE_PARAM = /state=[^&]+/u;
const COOKIE_STATE = /[=][A-Za-z0-9_-]+\./u;

describe("proxy", () => {
  it("sends visitors without a session to sign-in with a return path", () => {
    const response = call("/organisations?page=2");
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/signin");
    expect(location.searchParams.get("returnTo")).toBe("/organisations?page=2");
  });

  it("lets the sign-in, callback and health routes through", () => {
    for (const path of ["/auth/start", "/auth/callback", "/api/health"]) {
      expect(call(path).headers.get("location")).toBeNull();
    }
  });

  it("lets a request with a session cookie reach the server-side check", () => {
    expect(
      call("/", "barrels_admin_session=abc").headers.get("location")
    ).toBeNull();
  });

  it("sends signed-out /signin visitors to auth in one hop, the same hand-off /auth/start makes", () => {
    const path = "/signin?returnTo=%2Forganisations%3Fpage%3D2";
    const response = call(path);
    expect(response.status).toBe(307);
    const viaStart = startRoute(
      new NextRequest(
        "http://localhost:3012/auth/start?returnTo=%2Forganisations%3Fpage%3D2"
      )
    );
    // The state is random per request; everything else must match.
    const normalise = (value: string | null) =>
      (value ?? "").replace(STATE_PARAM, "state=STATE");
    const normaliseCookie = (value: string | null) =>
      (value ?? "").replace(COOKIE_STATE, "=STATE.");
    expect(normalise(response.headers.get("location"))).toBe(
      normalise(viaStart.headers.get("location"))
    );
    expect(normaliseCookie(response.headers.get("set-cookie"))).toBe(
      normaliseCookie(viaStart.headers.get("set-cookie"))
    );
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin).toBe(new URL(env.AUTH_APP_URL).origin);
    expect(location.pathname).toBe("/continue");
    expect(location.searchParams.get("app")).toBe("barrels-admin");
    expect(response.headers.get("set-cookie")).toContain(
      `${env.BARRELS_ADMIN_SESSION_COOKIE_NAME}_sso=`
    );
    expect(response.headers.get("set-cookie")).toContain("Path=/auth");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("keeps the expired sign-in message on the sign-in page", () => {
    expect(call("/signin?sign_in=expired").headers.get("location")).toBeNull();
  });
});
