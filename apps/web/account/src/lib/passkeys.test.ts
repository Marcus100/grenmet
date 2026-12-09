import { afterEach, describe, expect, it, vi } from "vitest";
import { needsFreshSignIn, ownOrigin } from "./passkeys";

describe("needsFreshSignIn", () => {
  it("is true for a 403 with a fresh-sign-in code", () => {
    for (const code of [
      "recent_sign_in_required",
      "two_step_session_required",
    ]) {
      expect(needsFreshSignIn({ status: 403, data: { code } })).toBe(true);
    }
  });

  it("is false for other statuses, codes and shapes", () => {
    expect(
      needsFreshSignIn({
        status: 403,
        data: { code: "mailbox_proof_required" },
      })
    ).toBe(false);
    expect(
      needsFreshSignIn({
        status: 409,
        data: { code: "recent_sign_in_required" },
      })
    ).toBe(false);
    expect(needsFreshSignIn({ status: 403 })).toBe(false);
    expect(needsFreshSignIn(null)).toBe(false);
  });
});

describe("ownOrigin", () => {
  it("uses the forwarded host and protocol", () => {
    const headers = new Headers({
      host: "internal:3018",
      "x-forwarded-host": "account.barrels.gd",
      "x-forwarded-proto": "https",
    });
    expect(ownOrigin(headers)).toBe("https://account.barrels.gd");
  });

  it("uses http for localhost and null with no host", () => {
    expect(ownOrigin(new Headers({ host: "localhost:3018" }))).toBe(
      "http://localhost:3018"
    );
    expect(ownOrigin(new Headers())).toBeNull();
  });
});

describe("ownOrigin on Cloudflare Workers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ignores forwarded headers, which the visitor controls", () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    const headers = new Headers({
      host: "account.barrels.gd",
      "x-forwarded-host": "evil.example.net",
      "x-forwarded-proto": "http",
    });
    expect(ownOrigin(headers)).toBe("https://account.barrels.gd");
  });
});
