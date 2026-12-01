import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/account-links", () => ({
  accountPageUrl: (path: string) =>
    new URL(path, "https://account.barrels.gd").toString(),
}));

import { GET as passwordGET } from "./password/route";
import { GET as securityGET } from "./security/route";
import { GET as sessionsGET } from "./sessions/route";

const request = new NextRequest("https://auth.barrels.gd/password?x=1");

// Each old auth path answers 308 Permanent Redirect to exactly one account path.
describe("legacy account paths on auth", () => {
  it.each([
    ["/password", passwordGET, "https://account.barrels.gd/security/password"],
    ["/security", securityGET, "https://account.barrels.gd/security"],
    ["/sessions", sessionsGET, "https://account.barrels.gd/security/sessions"],
  ])("%s answers 308 to the account app", (_, handler, target) => {
    const response = handler(request);
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(target);
  });

  it("ignores the query string: the target is fixed", () => {
    const response = passwordGET(
      new NextRequest(
        "https://auth.barrels.gd/password?next=https://evil.example"
      )
    );
    expect(response.headers.get("location")).toBe(
      "https://account.barrels.gd/security/password"
    );
  });
});
