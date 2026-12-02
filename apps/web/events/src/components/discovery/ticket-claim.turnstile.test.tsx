import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { claimTickets } from "@/data/actions";
import type { EventDetail } from "@/domain/types";
import { makeRefundTerms } from "@/test/factories";
import { TicketClaim } from "./ticket-claim";

const resets: number[] = [];
const testEnv = vi.hoisted(() => ({
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "events-test-site-key-01",
}));

vi.mock("@/data/actions", () => ({ claimTickets: vi.fn() }));
vi.mock("@/lib/navigation", () => ({ goToCheckout: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/events/free-night",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/env", () => ({ env: testEnv }));
vi.mock("@barrelsgd/ui/components/ui/turnstile", () => ({
  Turnstile: ({
    onToken,
    resetKey,
    siteKey,
  }: {
    onToken: (token: string | null) => void;
    resetKey?: number;
    siteKey?: string;
  }) => {
    resets.push(resetKey ?? 0);
    return siteKey ? (
      <button onClick={() => onToken("turnstile-token-01")} type="button">
        Solve check
      </button>
    ) : null;
  },
}));

type Tier = EventDetail["tiers"][number];

const freeTier: Tier = {
  id: "tier-1",
  name: "Registration",
  allocation: 100,
  held: 0,
  perAccountLimit: 4,
  remaining: 100,
  price: { amountMinor: 0, currency: "XCD" },
};

beforeEach(() => {
  resets.length = 0;
  testEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "events-test-site-key-01";
  vi.mocked(claimTickets).mockReset();
});

describe("TicketClaim Turnstile (#2349)", () => {
  it("shows the widget when a site key is configured and sends its token", async () => {
    vi.mocked(claimTickets).mockResolvedValue({
      ok: false,
      error: "Verification failed",
    });
    render(
      <TicketClaim
        refundTerms={makeRefundTerms()}
        slug="free-night"
        tiers={[freeTier]}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Solve check" }));
    fireEvent.click(
      screen.getByRole("button", { name: "More Registration tickets" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Get 1 ticket" }));
    await vi.waitFor(() => expect(claimTickets).toHaveBeenCalledOnce());
    expect(claimTickets).toHaveBeenCalledWith(
      "free-night",
      [{ tierId: "tier-1", quantity: 1 }],
      undefined,
      "turnstile-token-01"
    );
    // The token is single-use: the widget is reset for the next attempt.
    await vi.waitFor(() => expect(Math.max(...resets)).toBe(1));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Verification failed"
    );
  });

  it("submits without a token when no site key is set", async () => {
    // The API's EVENTS_TURNSTILE_ENABLED is off until the site key is set, so
    // the form must work with no widget and no token.
    testEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "";
    vi.mocked(claimTickets).mockResolvedValue({
      ok: false,
      error: "Sold out",
    });
    render(
      <TicketClaim
        refundTerms={makeRefundTerms()}
        slug="free-night"
        tiers={[freeTier]}
      />
    );
    expect(screen.queryByRole("button", { name: "Solve check" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "More Registration tickets" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Get 1 ticket" }));
    await vi.waitFor(() => expect(claimTickets).toHaveBeenCalledOnce());
    expect(claimTickets).toHaveBeenCalledWith(
      "free-night",
      [{ tierId: "tier-1", quantity: 1 }],
      undefined,
      undefined
    );
  });
});
