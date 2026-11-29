// Shapes the booking components exchange with their host app. The host owns
// the server calls (Server Actions, route handlers) and passes them in as
// props; these types describe the data and the action callbacks only.

import type { BookingPublicDetail } from "@barrelsgd/api-client";
import type { Outcome } from "./booking-errors";

export interface SlotChoice {
  ends_at: string;
  starts_at: string;
}

/** Open slots for a window of days, in the studio's timezone (IANA name). */
export interface SlotList {
  /**
   * What booking this service with the asked-for add-ons charges when it is
   * made, in minor units (0 = nothing). Absent from older hosts.
   */
  dueAtBookingMinor?: number;
  /** An anonymous visitor must pass the emailed-code step first. */
  emailCodeRequired?: boolean;
  slots: SlotChoice[];
  timezone: string;
}

/** What the booking form sends when the visitor submits a request. */
export interface BookingInput {
  /** Chosen add-ons (storefront `add_ons` ids), at most five. */
  addOnIds?: readonly string[];
  email: string;
  /** Proof from a confirmed emailed code; required when a deposit is due. */
  emailProof?: string;
  idempotencyKey: string;
  marketingConsent: boolean;
  name: string;
  notes: string;
  phone: string;
  /** The visitor ticked "remind me to book again" (only offered when the service has `rebook_after_days`). */
  rebookReminder?: boolean;
  serviceId: string;
  startsAt: string;
  turnstileToken: string;
  website: string;
}

/** A created booking plus the manage token, which is shown only once. */
export interface Booked {
  booking: BookingPublicDetail;
  manageToken: string;
}

/** Ask for an emailed code. The proof it leads to is bound to all three fields. */
export interface EmailCodeRequestInput {
  /** The add-ons the booking will include (the code is asked for on the combined price). */
  addOnIds?: readonly string[];
  email: string;
  serviceId: string;
  startsAt: string;
  /** Single use: the widget is solved again before the booking is created. */
  turnstileToken: string;
}

/** `required: false` means no code is needed (no deposit, or a signed-in exemption). */
export interface EmailCodeSent {
  expiresInSeconds: number;
  required: boolean;
}

export interface EmailCodeConfirmInput {
  code: string;
  email: string;
  serviceId: string;
  startsAt: string;
}

/** Single-use proof, sent as `emailProof` when the booking is created. */
export interface EmailProof {
  expiresInSeconds: number;
  proof: string;
}

/** Calls the new-booking form needs. Each one returns an outcome, never throws for API answers. */
export interface BookingFlowActions {
  confirmEmailCode: (
    input: EmailCodeConfirmInput
  ) => Promise<Outcome<EmailProof>>;
  /** `addOnIds` make each slot longer; leave them out for the service alone. */
  loadSlots: (
    serviceId: string,
    firstDay: string,
    addOnIds?: readonly string[]
  ) => Promise<Outcome<SlotList>>;
  requestEmailCode: (
    input: EmailCodeRequestInput
  ) => Promise<Outcome<EmailCodeSent>>;
  submitBooking: (input: BookingInput) => Promise<Outcome<Booked>>;
}

/** Calls the manage-a-booking page needs. The token identifies the booking. */
export interface ManageBookingActions {
  /** `reason` is the customer's optional note (null when left blank); the business sees it. */
  cancel: (
    token: string,
    reason: string | null
  ) => Promise<Outcome<BookingPublicDetail>>;
  loadSlots: (token: string, firstDay: string) => Promise<Outcome<SlotList>>;
  reschedule: (
    token: string,
    startsAt: string
  ) => Promise<Outcome<BookingPublicDetail>>;
  /** Switch off the reminder to book again (#2075); hosts without it show no button. */
  stopRebookReminder?: (token: string) => Promise<Outcome<BookingPublicDetail>>;
}
