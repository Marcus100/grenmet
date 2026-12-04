import { describe, expect, it, vi } from "vitest";
import { sanitizeEvent } from "./analytics-policy";

describe("gms counts-only events", () => {
  it("accepts units_switched with metric or imperial only", () => {
    expect(sanitizeEvent("gms", "units_switched", { to: "metric" })).toEqual({
      to: "metric",
    });
    expect(sanitizeEvent("gms", "units_switched", { to: "imperial" })).toEqual({
      to: "imperial",
    });
    expect(sanitizeEvent("gms", "units_switched", { to: "kelvin" })).toBeNull();
  });

  it("rejects units_switched properties it does not list", () => {
    expect(
      sanitizeEvent("gms", "units_switched", { to: "metric", extra: "x" })
    ).toBeNull();
    expect(sanitizeEvent("gms", "units_switched", {})).toBeNull();
  });

  it("accepts newsletter_signup_submitted with no properties", () => {
    expect(sanitizeEvent("gms", "newsletter_signup_submitted", {})).toEqual({});
    expect(
      sanitizeEvent("gms", "newsletter_signup_submitted", { email: "a@b.c" })
    ).toBeNull();
  });

  it("keeps the new events to gms only", () => {
    expect(
      sanitizeEvent("elections", "units_switched", { to: "metric" })
    ).toBeNull();
    expect(sanitizeEvent("mbia", "newsletter_signup_submitted", {})).toBeNull();
  });
});

describe("GA4 release from NEXT_PUBLIC_RELEASE (#2637)", () => {
  it("attaches the deployed release instead of unknown", async () => {
    const { configForOrigin } = await import("./analytics-policy");
    expect(
      configForOrigin("gms", "https://weather.barrels.gd", "v1.19.0")?.release
    ).toBe("v1.19.0");
  });

  it("falls back to unknown when no release is set", async () => {
    const { configForOrigin } = await import("./analytics-policy");
    expect(
      configForOrigin("gms", "https://weather.barrels.gd", "  ")?.release
    ).toBe("unknown");
    expect(
      configForOrigin("gms", "https://weather.barrels.gd", undefined)?.release
    ).toBe("unknown");
  });

  it("reads NEXT_PUBLIC_RELEASE from the public env by default", async () => {
    vi.stubEnv("NEXT_PUBLIC_RELEASE", "v1.20.0");
    try {
      const { configForOrigin } = await import("./analytics-policy");
      expect(
        configForOrigin("gms", "https://weather.barrels.gd")?.release
      ).toBe("v1.20.0");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
