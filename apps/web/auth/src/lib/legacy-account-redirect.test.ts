import { beforeEach, describe, expect, it, vi } from "vitest";

const { envValues } = vi.hoisted(() => ({
  envValues: {
    ACCOUNT_APP_URL: "https://account.barrels.gd" as string | undefined,
    ACCOUNT_SSO_ENABLED: "true" as string | undefined,
    NODE_ENV: "production" as string,
  },
}));

vi.mock("@/lib/env", () => ({ env: envValues }));

import { legacyAccountRedirect } from "./legacy-account-redirect";

const REQUEST = "https://auth.barrels.gd/security?view=all";

beforeEach(() => {
  envValues.ACCOUNT_APP_URL = "https://account.barrels.gd";
  envValues.ACCOUNT_SSO_ENABLED = "true";
});

describe("legacyAccountRedirect and account sign-in (#2307)", () => {
  it("answers 308 to the account page, keeping the query string, when sign-in is configured", () => {
    const response = legacyAccountRedirect("/security", REQUEST);
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(
      "https://account.barrels.gd/security?view=all"
    );
  });

  it.each([undefined, "", "false"])(
    "answers 503 with no redirect when ACCOUNT_SSO_ENABLED=%j",
    (value) => {
      envValues.ACCOUNT_SSO_ENABLED = value;
      const response = legacyAccountRedirect("/security", REQUEST);
      expect(response.status).toBe(503);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  );
});
