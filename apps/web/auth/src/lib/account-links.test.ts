import { beforeEach, describe, expect, it, vi } from "vitest";

const { envValues } = vi.hoisted(() => ({
  envValues: {
    ACCOUNT_APP_URL: undefined as string | undefined,
    NODE_ENV: "production" as string,
  },
}));

vi.mock("@/lib/env", () => ({ env: envValues }));

import { accountPageHref, accountPageUrl } from "./account-links";

beforeEach(() => {
  envValues.ACCOUNT_APP_URL = undefined;
  envValues.NODE_ENV = "production";
});

describe("accountPageUrl", () => {
  it("builds each moved page on the configured account host", () => {
    envValues.ACCOUNT_APP_URL = "https://account.barrels.gd";

    expect(accountPageUrl("/security")).toBe(
      "https://account.barrels.gd/security"
    );
    expect(accountPageUrl("/security/password")).toBe(
      "https://account.barrels.gd/security/password"
    );
    expect(accountPageUrl("/security/sessions")).toBe(
      "https://account.barrels.gd/security/sessions"
    );
  });

  it("uses the account dev port only in development", () => {
    envValues.NODE_ENV = "development";
    expect(accountPageUrl("/security")).toBe("http://localhost:3018/security");
  });

  it("returns no URL in production when the host is not configured, so no redirect is guessed", () => {
    expect(accountPageUrl("/security/password")).toBeNull();
  });

  it("links to auth's home, not a guessed host, when the host is unknown", () => {
    expect(accountPageHref("/security")).toBe("/");
    envValues.ACCOUNT_APP_URL = "https://account.barrels.gd";
    expect(accountPageHref("/security")).toBe(
      "https://account.barrels.gd/security"
    );
  });
});
