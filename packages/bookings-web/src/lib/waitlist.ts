// The waitlist for a fully booked day (#2054, gap 8): the join form's shapes,
// the host's calls (WaitlistActions) and the plain wording for each refusal.
// Pure: no React, so it stays unit-testable without a DOM.

/** The part of the day a waitlist customer will take (local time). */
export const WAITLIST_WINDOWS = [
  "any",
  "morning",
  "afternoon",
  "evening",
] as const;
export type WaitlistWindow = (typeof WAITLIST_WINDOWS)[number];

export const WAITLIST_WINDOW_LABELS: Record<WaitlistWindow, string> = {
  any: "Any time",
  morning: "Morning",
  afternoon: "Afternoon",
  evening: "Evening",
};

/** Said after a successful join. Set out in the API's own terms. */
export const WAITLIST_CONFIRMATION =
  "You are on the waitlist. If a time opens for this day, we will email you, and you may get a few such emails at most. The first person to book gets the time; times are not held for anyone. Every email has a link to leave the waitlist.";

/** The stable codes the join form reports, each with plain wording. */
export type WaitlistFailureCode =
  | "closed"
  | "day_closed"
  | "full"
  | "verification"
  | "invalid"
  | "not_found"
  | "rate_limited"
  | "code_rejected"
  | "code_locked"
  | "code_limited"
  | "code_unavailable"
  | "unavailable";

export interface WaitlistFailure {
  code: WaitlistFailureCode;
  message: string;
  ok: false;
}

export type WaitlistOutcome<T> = { data: T; ok: true } | WaitlistFailure;

export interface WaitlistCodeSent {
  expiresInSeconds: number;
  /** False when a signed-in account already vouches for the email. */
  required: boolean;
}

export interface WaitlistProof {
  expiresInSeconds: number;
  proof: string;
}

export interface WaitlistJoined {
  /** The day the visitor asked for (YYYY-MM-DD), echoed back for the confirmation. */
  day: string;
}

export interface WaitlistCodeRequestInput {
  day: string;
  email: string;
  serviceId: string;
  turnstileToken: string;
}

export interface WaitlistCodeConfirmInput {
  code: string;
  day: string;
  email: string;
  serviceId: string;
}

export interface WaitlistJoinInput {
  customerEmail: string;
  customerName: string;
  customerPhone: string | null;
  day: string;
  emailProof: string | null;
  /** Null for "anyone". */
  providerId: string | null;
  serviceId: string;
  turnstileToken: string;
  /** Empty unless the honeypot was filled in: the API then stores nothing. */
  website: string;
  window: WaitlistWindow;
}

/**
 * The host's waitlist calls. Each one returns an outcome and never throws for
 * an API answer; a network fault or a bug reaches the error boundary instead.
 */
export interface WaitlistActions {
  confirmCode: (
    input: WaitlistCodeConfirmInput
  ) => Promise<WaitlistOutcome<WaitlistProof>>;
  join: (input: WaitlistJoinInput) => Promise<WaitlistOutcome<WaitlistJoined>>;
  requestCode: (
    input: WaitlistCodeRequestInput
  ) => Promise<WaitlistOutcome<WaitlistCodeSent>>;
}

const MESSAGES: Record<WaitlistFailureCode, string> = {
  closed:
    "This business is not taking waitlist requests right now. Please contact the business, or try again later.",
  day_closed:
    "The business is not open on this day, so there is no waitlist for it. Choose another day to see its times.",
  full: "You already have three open waitlist requests with this business. Use the leave link in one of their emails to free a place before you add another.",
  verification:
    "Please confirm your email address with the code we send you, then join the waitlist again.",
  invalid:
    "Please check the name, the email address and the date, then try again.",
  not_found: "Online booking is not available for this business right now.",
  rate_limited:
    "Too many requests from this connection. Please wait a few minutes and try again.",
  code_rejected:
    "That code isn't right, or it has expired. Check the latest email we sent, or ask for a new code.",
  code_locked:
    "Too many wrong codes. For your security this email is locked for about 15 minutes. Please try again after that, or use a different email address.",
  code_limited:
    "We can't send another code just yet. Please wait a few minutes (up to an hour if you've asked several times) and try again.",
  code_unavailable:
    "Email verification is unavailable right now. Nothing has been added to the waitlist. Please try again in a minute.",
  unavailable:
    "We couldn't reach the booking service. Nothing has been added to the waitlist. Please try again in a moment.",
};

export function waitlistFailure(code: WaitlistFailureCode): WaitlistFailure {
  return { code, message: MESSAGES[code], ok: false };
}

/** The wording for a request that failed (no code sent, or a join refused). */
export function waitlistMessage(code: WaitlistFailureCode): string {
  return MESSAGES[code];
}

/**
 * Maps an API answer to a waitlist failure. `step` says which call failed,
 * because the same status means different things on each: 429 is a send
 * limit on the code request and a lock on the code check.
 */
export function classifyWaitlistFailure(
  status: number,
  marker: { code?: string; detail?: string },
  step: "code-request" | "code-confirm" | "join"
): WaitlistFailure {
  // The stable code may arrive as `code` or only inside the detail text.
  const says = (mark: string) =>
    marker.code === mark || (marker.detail?.includes(mark) ?? false);
  if (status === 409 && says("WAITLIST_CLOSED")) {
    return waitlistFailure("closed");
  }
  if (status === 409 && says("WAITLIST_DAY_CLOSED")) {
    return waitlistFailure("day_closed");
  }
  if (status === 409 && says("WAITLIST_FULL")) {
    return waitlistFailure("full");
  }
  if (status === 403 && says("email_verification_required")) {
    return waitlistFailure("verification");
  }
  if (status === 404) {
    return waitlistFailure("not_found");
  }
  if (status === 422) {
    return waitlistFailure("invalid");
  }
  if (status === 503) {
    return waitlistFailure("code_unavailable");
  }
  if (step === "code-confirm") {
    if (status === 400) {
      return waitlistFailure("code_rejected");
    }
    if (status === 429) {
      return waitlistFailure("code_locked");
    }
    return waitlistFailure("code_unavailable");
  }
  if (step === "code-request" && status === 429) {
    return waitlistFailure("code_limited");
  }
  if (status === 429) {
    return waitlistFailure("rate_limited");
  }
  return waitlistFailure("unavailable");
}
