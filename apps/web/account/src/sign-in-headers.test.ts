import { describe, expect, it } from "vitest";
import { signInHeaderRules } from "./sign-in-headers";

describe("sign-in page headers", () => {
  // An invitation token travels in /signin?returnTo=, so the page must not
  // leak its address to another site through the Referer header.
  it("sends no referrer from /signin", () => {
    expect(signInHeaderRules).toContainEqual({
      source: "/signin",
      headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
    });
  });
});
