// The business's WiPay account, for Settings > Payments. Plain data and pure
// helpers only: safe to import from Client and Server Components. The API never
// returns the account number, API key or webhook secret; this file only reads
// the public flags (has_credentials, environment, the two timestamps).

import type {
  BookingProfilePublic,
  MerchantAccountPublic,
  ProviderKey,
} from "@barrelsgd/api-client";

export type WipayState = "not_set_up" | "sandbox" | "sandbox_verified" | "live";

/** Words for each payment provider the API names. Exhaustive on purpose. */
export function providerLabel(provider: ProviderKey): string {
  switch (provider) {
    case "wipay":
      return "WiPay";
    case "stripe":
      return "Stripe";
    case "manual":
      return "Manual";
    default: {
      const unreachable: never = provider;
      return unreachable;
    }
  }
}

/** The WiPay entry in the organisation's accounts; other providers are ignored here. */
export function wipayAccount(
  accounts: readonly MerchantAccountPublic[]
): MerchantAccountPublic | null {
  return accounts.find((account) => account.provider === "wipay") ?? null;
}

/**
 * The four states the card shows. Live needs the owner's approval; the sandbox
 * proof is a timestamp the API sets when the test checkout is verified.
 */
export function wipayState(account: MerchantAccountPublic | null): WipayState {
  if (!account?.has_credentials) {
    return "not_set_up";
  }
  if (account.environment === "live" && account.live_approved_at) {
    return "live";
  }
  if (account.sandbox_verified_at) {
    return "sandbox_verified";
  }
  return "sandbox";
}

/**
 * The environment a save or toggle sends. The Studio never moves an account to
 * live: an account the owner approved stays live, anything else is sandbox.
 */
export function wipayEnvironmentToSend(
  account: MerchantAccountPublic | null
): "sandbox" | "live" {
  return account?.environment === "live" && account.live_approved_at
    ? "live"
    : "sandbox";
}

export const WIPAY_STATE_TEXT: Record<
  WipayState,
  { label: string; detail: string }
> = {
  not_set_up: {
    label: "Not set up",
    detail:
      "Add your WiPay account number, API key and webhook secret. Until then, deposits are not taken through WiPay.",
  },
  sandbox: {
    label: "Sandbox",
    detail:
      "Test mode. Run a test checkout to check the account. No real money moves.",
  },
  sandbox_verified: {
    label: "Sandbox verified",
    detail:
      "The test checkout worked. Barrels still has to approve live payments before real deposits go through WiPay.",
  },
  live: {
    label: "Live",
    detail: "Approved by Barrels. Deposits are paid into your WiPay account.",
  },
};

export interface WipayTestNotice {
  message: string;
  tone: "success" | "info";
}

/** The note on Settings after the sandbox test checkout returns the customer. */
export function wipayTestNotice(
  value: string | string[] | undefined
): WipayTestNotice | null {
  if (value === "paid") {
    return {
      tone: "success",
      message:
        "Test payment received. The sandbox account is verified. Barrels can now approve it for live payments.",
    };
  }
  if (value === "cancelled") {
    return {
      tone: "info",
      message: "The test checkout was cancelled. Nothing was charged.",
    };
  }
  return null;
}

/**
 * A stored business payment link whose host is not on the provider allowlist
 * (PAYMENTS_PAYMENT_LINK_HOSTS, #1671). The link still works for customers; the
 * business should replace it with one from a listed payment provider.
 */
export function paymentLinkHostWarning(
  profile: BookingProfilePublic
): string | null {
  if (
    !profile.deposit_payment_link ||
    profile.payment_link_host_allowed !== false
  ) {
    return null;
  }
  return "Your payment link is not from a payment provider we recognise. Customers can still use it, but replace it with a WiPay, PayPal, Stripe or Square link.";
}
