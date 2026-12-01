import type { BookingStorefront } from "@barrelsgd/api-client";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Outcome } from "../lib/booking-errors";
import { addDays, localDay } from "../lib/booking-format";
import type { BookingFlowActions, SlotList } from "../lib/booking-types";
import type { WaitlistActions } from "../lib/waitlist";
import { BookingFlow } from "./booking-flow";

const TZ = "America/Grenada";
const DAY = addDays(localDay(new Date(), TZ), 2);
const SERVICE_ID = "7a1b0a52-7c12-4c53-9e0f-9d8f2b2f6c11";
const JOIN_HEADING = /Join the waitlist for this day/u;
const NO_TIMES = /No times are open on these dates/u;

const empty: Outcome<SlotList> = {
  ok: true,
  data: { timezone: TZ, slots: [] },
};

function storefront(waitlistEnabled: boolean): BookingStorefront {
  return {
    slug: "test-studio",
    display_name: "Test Studio",
    timezone: TZ,
    currency: "XCD",
    cancel_cutoff_hours: 24,
    waitlist_enabled: waitlistEnabled,
    contact: {
      phone: null,
      whatsapp: null,
      instagram: null,
      email: null,
    },
    providers: [],
    brand_color: null,
    logo_url: null,
    services: [
      {
        id: SERVICE_ID,
        name: "Free brows",
        category: "Brows",
        description: null,
        duration_min: 30,
        price_minor: 3000,
        deposit_minor: 0,
      },
    ],
  } as unknown as BookingStorefront;
}

const actions: BookingFlowActions = {
  confirmEmailCode: vi.fn(),
  loadSlots: vi.fn(() => Promise.resolve(empty)),
  requestEmailCode: vi.fn(),
  submitBooking: vi.fn(),
};

const waitlist: WaitlistActions = {
  confirmCode: vi.fn(),
  join: vi.fn(),
  requestCode: vi.fn(),
};

/** The flow on the times step for a service and a day that has no free times. */
function renderOnEmptyDay(waitlistEnabled: boolean, withActions = true) {
  return render(
    <BookingFlow
      actions={actions}
      initialDay={DAY}
      initialOnTimes
      initialServiceId={SERVICE_ID}
      managePath="/booking"
      storefront={storefront(waitlistEnabled)}
      studioName="Test Studio"
      turnstileSiteKey=""
      waitlist={withActions ? waitlist : undefined}
    />
  );
}

describe("booking flow: waitlist on an empty day", () => {
  it("offers no join form while the business has the waitlist off", async () => {
    renderOnEmptyDay(false);
    await waitFor(() => expect(screen.getByText(NO_TIMES)).toBeInTheDocument());
    expect(screen.queryByText(JOIN_HEADING)).not.toBeInTheDocument();
  });

  it("shows the join form on an empty day once the waitlist is on", async () => {
    renderOnEmptyDay(true);
    expect(await screen.findByText(JOIN_HEADING)).toBeInTheDocument();
  });

  it("offers nothing when the host passes no waitlist actions, even if on", async () => {
    renderOnEmptyDay(true, false);
    await waitFor(() => expect(screen.getByText(NO_TIMES)).toBeInTheDocument());
    expect(screen.queryByText(JOIN_HEADING)).not.toBeInTheDocument();
  });
});
