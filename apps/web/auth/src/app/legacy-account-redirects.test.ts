import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const base = vi.hoisted(() => ({
  url: "https://account.barrels.gd" as string | null,
}));

vi.mock("@/lib/account-links", () => ({
  accountPageUrl: (path: string) =>
    base.url === null ? null : new URL(path, base.url).toString(),
}));

import { GET as accessGET } from "./access/route";
import { GET as appsGET } from "./apps/route";
import { GET as passwordGET } from "./password/route";
import { GET as rewardsGET } from "./rewards/route";
import { GET as securityGET } from "./security/route";
import { GET as sessionsGET } from "./sessions/route";
import { GET as ticketsGET } from "./tickets/route";

const request = new NextRequest("https://auth.barrels.gd/password");

beforeEach(() => {
  base.url = "https://account.barrels.gd";
});

// Each old auth path answers 308 Permanent Redirect to exactly one account path.
describe("legacy account paths on auth", () => {
  it.each([
    ["/password", passwordGET, "https://account.barrels.gd/security/password"],
    ["/security", securityGET, "https://account.barrels.gd/security"],
    ["/sessions", sessionsGET, "https://account.barrels.gd/security/sessions"],
    ["/access", accessGET, "https://account.barrels.gd/access"],
    ["/apps", appsGET, "https://account.barrels.gd/apps"],
    ["/rewards", rewardsGET, "https://account.barrels.gd/rewards"],
    ["/tickets", ticketsGET, "https://account.barrels.gd/tickets"],
  ])("%s answers 308 to the account app", (_, handler, target) => {
    const response = handler(request);
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(target);
  });

  it("carries the query string over and keeps the host and path fixed", () => {
    const response = passwordGET(
      new NextRequest(
        "https://auth.barrels.gd/password?view=upcoming&next=https://evil.example"
      )
    );
    expect(response.headers.get("location")).toBe(
      "https://account.barrels.gd/security/password?view=upcoming&next=https://evil.example"
    );
  });
});

// Without a known account host a 308 would be cached with a wrong target, so
// the route answers 503 and sends no Location at all.
describe("when the account host is not configured", () => {
  it.each([
    ["/password", passwordGET],
    ["/security", securityGET],
    ["/sessions", sessionsGET],
    ["/access", accessGET],
    ["/apps", appsGET],
    ["/rewards", rewardsGET],
    ["/tickets", ticketsGET],
  ])("%s answers 503 with no redirect and no caching", (_, handler) => {
    base.url = null;
    const response = handler(request);
    expect(response.status).toBe(503);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
