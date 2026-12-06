import { describe, expect, it } from "vitest";
import { configForOrigin, sanitizeEvent } from "./analytics-policy";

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
  it("attaches the deployed release instead of unknown", () => {
    expect(
      configForOrigin("gms", "https://weather.barrels.gd", "v1.19.0")?.release
    ).toBe("v1.19.0");
  });

  it("falls back to unknown when no release is set", () => {
    expect(
      configForOrigin("gms", "https://weather.barrels.gd", "  ")?.release
    ).toBe("unknown");
    expect(configForOrigin("gms", "https://weather.barrels.gd")?.release).toBe(
      "unknown"
    );
  });
});

describe("PostHog key from the run-time environment (#2637)", () => {
  const KEY = "phc_test_project_key_01";
  const ORIGIN = "https://events.barrels.gd";

  it("uses the key the server supplies and defaults to the US host", () => {
    expect(
      configForOrigin("events", ORIGIN, "v1", { key: KEY, host: "" })?.posthog
    ).toEqual({ key: KEY, host: "https://us.i.posthog.com" });
    expect(
      configForOrigin("events", ORIGIN, "v1", { key: KEY })?.posthog
    ).toEqual({ key: KEY, host: "https://us.i.posthog.com" });
  });

  it("accepts the EU host and ignores a trailing slash", () => {
    expect(
      configForOrigin("events", ORIGIN, "v1", {
        key: ` ${KEY} `,
        host: "https://eu.i.posthog.com/",
      })?.posthog
    ).toEqual({ key: KEY, host: "https://eu.i.posthog.com" });
  });

  it("stays off without a key, with a malformed key or an unknown host", () => {
    expect(configForOrigin("events", ORIGIN, "v1")?.posthog).toBeNull();
    expect(
      configForOrigin("events", ORIGIN, "v1", { key: "" })?.posthog
    ).toBeNull();
    expect(
      configForOrigin("events", ORIGIN, "v1", { key: "phc_bad key!" })?.posthog
    ).toBeNull();
    expect(
      configForOrigin("events", ORIGIN, "v1", {
        key: KEY,
        host: "https://collector.example.test",
      })?.posthog
    ).toBeNull();
  });

  it("accepts only the public project-key prefix", () => {
    // A personal API key (phx_) or any other secret set by mistake stays unused.
    for (const key of [
      "phx_test_personal_key_01",
      "test_project_key_without_prefix",
      "phc_short",
    ]) {
      expect(
        configForOrigin("events", ORIGIN, "v1", { key })?.posthog
      ).toBeNull();
    }
    expect(
      configForOrigin("signal", "https://signal.barrels.gd", "v1", { key: KEY })
        ?.posthog
    ).toEqual({ key: KEY, host: "https://us.i.posthog.com" });
  });

  it("keeps the client sites and static sites off even with a key", () => {
    for (const [app, origin] of [
      ["gms", "https://weather.barrels.gd"],
      ["mbia", "https://mbia.barrels.gd"],
      ["docs", "https://docs.barrels.gd"],
      ["elections", "https://elections.barrels.gd"],
    ] as const) {
      const config = configForOrigin(app, origin, "v1", { key: KEY });
      expect(config?.ga4).toBeTruthy();
      expect(config?.posthog).toBeNull();
    }
  });

  it("never configures staging, local or unapproved origins", () => {
    for (const origin of [
      "https://events.staging.barrels.gd",
      "http://localhost:3009",
    ]) {
      expect(configForOrigin("events", origin, "v1", { key: KEY })).toBeNull();
    }
    expect(
      configForOrigin("bookings", "https://bookings.barrels.gd", "v1", {
        key: KEY,
      })
    ).toBeNull();
  });
});
