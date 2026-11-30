import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSignupStatus, SIGNUP_CLOSED } from "@/lib/business-signup";

vi.mock("server-only", () => ({}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock("next/headers", () => ({
  headers: () =>
    Promise.resolve(new Headers({ "x-forwarded-for": "203.0.113.7" })),
}));
vi.mock("@/env", () => ({
  env: {
    AUTH_API_URL: "http://api.test",
    TRUSTED_WEB_SECRET: "fake-secret-fake-secret-fake-secret-0",
    VISITOR_IP_PROXY_HOPS: 1,
  },
}));
const { reportError } = vi.hoisted(() => ({ reportError: vi.fn() }));
vi.mock("@/lib/report-error", () => ({ reportError }));

describe("getSignupStatus", () => {
  beforeEach(() => {
    reportError.mockClear();
    vi.unstubAllGlobals();
  });

  it("reads the public switch with the visitor's own address", async () => {
    let sent: Request | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((request: Request) => {
        sent = request;
        return Promise.resolve(
          Response.json({ enabled: true, trial_days: 30 })
        );
      })
    );

    await expect(getSignupStatus()).resolves.toEqual({
      enabled: true,
      trialDays: 30,
    });
    const url = new URL(sent?.url ?? "");
    expect(url.pathname).toBe("/api/v1/bookings/public/businesses/sign-up");
    expect(sent?.headers.get("x-visitor-ip")).toBe("203.0.113.7");
  });

  it("counts a failed read as closed and reports it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("down", { status: 503 })))
    );

    await expect(getSignupStatus()).resolves.toEqual(SIGNUP_CLOSED);
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      "bookings-signup-status"
    );
  });
});
