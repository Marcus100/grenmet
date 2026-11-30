import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";

// startAppSignIn is server-only; the proxy test runs in node, not the RSC layer.
vi.mock("server-only", () => ({}));

function request(path: string, cookie?: string) {
  return new NextRequest(`http://localhost:3013${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

const STATE_SHAPE = /^[A-Za-z0-9_-]+$/u;

describe("proxy", () => {
  it("lets visitors read the home page and start sign-in", () => {
    for (const path of ["/", "/auth/start", "/api/health"]) {
      expect(proxy(request(path)).status).toBe(200);
    }
  });

  it("sends signed-out visitors from private pages to sign-in", () => {
    const response = proxy(request("/meteogram?point=mbia"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/signin");
    expect(location.searchParams.get("returnTo")).toBe("/meteogram?point=mbia");
  });

  it("lets a request with a session cookie through", () => {
    const response = proxy(request("/access", "gmsdash_session=abc"));
    expect(response.status).toBe(200);
  });

  it("keeps a failed sign-in on the page instead of looping back to auth", () => {
    const response = proxy(request("/signin?sign_in=expired"));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("sends signed-out /signin visitors to auth in one hop, with state and return path", () => {
    const response = proxy(
      request("/signin?returnTo=%2Fmeteogram%3Fpoint%3Dmbia")
    );
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/continue");
    expect(location.searchParams.get("app")).toBe("gmsdash");
    expect(location.searchParams.get("state")).toMatch(STATE_SHAPE);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("_sso=");
    expect(cookie).toContain(
      encodeURIComponent(encodeURIComponent("/meteogram?point=mbia"))
    );
    expect(cookie).toContain("Path=/auth");
  });
});
