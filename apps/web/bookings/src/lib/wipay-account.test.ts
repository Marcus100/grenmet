import type { MerchantAccountPublic } from "@barrelsgd/api-client";
import { describe, expect, it } from "vitest";
import {
  paymentLinkHostWarning,
  providerLabel,
  wipayAccount,
  wipayEnvironmentToSend,
  wipayState,
  wipayTestNotice,
} from "./wipay-account";

const PROVIDER_WARNING = /not from a payment provider we recognise/u;

const NOW = "2026-11-30T09:00:00Z";
const TEST_PAID = /Test payment received/u;
const NOT_CHARGED = /Nothing was charged/u;

function account(
  overrides: Partial<MerchantAccountPublic> = {}
): MerchantAccountPublic {
  return {
    provider: "wipay",
    environment: "sandbox",
    enabled: false,
    has_credentials: true,
    has_webhook_secret: true,
    sandbox_verified_at: null,
    live_approved_at: null,
    updated_at: NOW,
    ...overrides,
  };
}

describe("providerLabel", () => {
  it("names every provider the API sends, wipay included", () => {
    expect(providerLabel("wipay")).toBe("WiPay");
    expect(providerLabel("stripe")).toBe("Stripe");
    expect(providerLabel("manual")).toBe("Manual");
  });
});

describe("wipayAccount", () => {
  it("picks the WiPay entry and ignores other providers", () => {
    const wipay = account({ enabled: true });
    const list = [
      account({ provider: "stripe" }),
      account({ provider: "manual" }),
      wipay,
    ];
    expect(wipayAccount(list)).toBe(wipay);
  });

  it("is null when the business has no WiPay account", () => {
    expect(wipayAccount([account({ provider: "stripe" })])).toBeNull();
    expect(wipayAccount([])).toBeNull();
  });
});

describe("wipayState", () => {
  it("is not set up without an account or without its credentials", () => {
    expect(wipayState(null)).toBe("not_set_up");
    expect(wipayState(account({ has_credentials: false }))).toBe("not_set_up");
  });

  it("is sandbox until a test payment is verified", () => {
    expect(wipayState(account())).toBe("sandbox");
  });

  it("is sandbox verified once the sandbox proof is recorded", () => {
    expect(wipayState(account({ sandbox_verified_at: NOW }))).toBe(
      "sandbox_verified"
    );
  });

  it("is live only when the owner has approved live payments", () => {
    expect(
      wipayState(
        account({
          environment: "live",
          sandbox_verified_at: NOW,
          live_approved_at: NOW,
        })
      )
    ).toBe("live");
    expect(
      wipayState(account({ environment: "live", sandbox_verified_at: NOW }))
    ).toBe("sandbox_verified");
  });
});

describe("wipayEnvironmentToSend", () => {
  it("never moves an account to live: only an approved live account stays live", () => {
    expect(wipayEnvironmentToSend(null)).toBe("sandbox");
    expect(wipayEnvironmentToSend(account())).toBe("sandbox");
    expect(wipayEnvironmentToSend(account({ environment: "live" }))).toBe(
      "sandbox"
    );
    expect(
      wipayEnvironmentToSend(
        account({ environment: "live", live_approved_at: NOW })
      )
    ).toBe("live");
  });
});

describe("wipayTestNotice", () => {
  it("says the test payment was received", () => {
    expect(wipayTestNotice("paid")).toMatchObject({ tone: "success" });
    expect(wipayTestNotice("paid")?.message).toMatch(TEST_PAID);
  });

  it("says the test checkout was cancelled and nothing was charged", () => {
    expect(wipayTestNotice("cancelled")?.message).toMatch(NOT_CHARGED);
  });

  it("ignores any other or repeated value", () => {
    expect(wipayTestNotice(undefined)).toBeNull();
    expect(wipayTestNotice("bogus")).toBeNull();
    expect(wipayTestNotice(["paid", "paid"])).toBeNull();
  });
});

describe("paymentLinkHostWarning", () => {
  const link = "https://pay.example.test/salon";

  it("warns about a stored link the API flags as off the provider list", () => {
    expect(
      paymentLinkHostWarning({
        deposit_payment_link: link,
        payment_link_host_allowed: false,
      } as never)
    ).toMatch(PROVIDER_WARNING);
  });

  it("stays quiet for an allowed link, no link, or an older API without the flag", () => {
    expect(
      paymentLinkHostWarning({
        deposit_payment_link: "https://paypal.me/salon",
        payment_link_host_allowed: true,
      } as never)
    ).toBeNull();
    expect(
      paymentLinkHostWarning({
        deposit_payment_link: null,
        payment_link_host_allowed: false,
      } as never)
    ).toBeNull();
    expect(
      paymentLinkHostWarning({ deposit_payment_link: link } as never)
    ).toBeNull();
  });
});
