import { ResponseError } from "@barrelsgd/api-client";

/**
 * The detail the API sends with its 403 when no active Barrels account is available
 * for the Google email (switched off, erased, suppressed, or not allowed to be created). Copied from `google_complete` in
 * `apps/api/fastapi/src/auth/modern_service.py`. The API has no error code for
 * this case, so the stable text is the only way to tell it apart from the other
 * 403s (email mismatch, domain not managed by Google).
 *
 * Both sides pin the same sentence: the API test
 * `test_google_without_matching_account_returns_the_pinned_detail` in
 * `apps/api/fastapi/tests/auth/test_modern_auth.py` asserts the API still sends
 * it. If the wording changes, change both in the same PR.
 */
export const NO_ACCOUNT_DETAIL =
  "No active Barrels account is available for that Google email.";

/** The page the callback sends the browser to. The query value is a fixed enum. */
export type GoogleSignInFailure = "no-account" | "failed";

/**
 * - `no-account`: the API refused because no Barrels account matches. Expected, not reported.
 * - `refused`: the API answered a 4xx (expired state, browser mismatch, unverified identity,
 *   other 403). Expected, not reported.
 * - `unexpected`: anything else (5xx, network, a bug). Reported to Sentry.
 */
export type GoogleCallbackOutcome = "no-account" | "refused" | "unexpected";

function detailOf(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null || !("detail" in data)) {
    return;
  }
  return typeof data.detail === "string" ? data.detail : undefined;
}

export function classifyGoogleFailure(error: unknown): GoogleCallbackOutcome {
  if (!ResponseError.is(error)) {
    return "unexpected";
  }
  if (error.status === 403 && detailOf(error.data) === NO_ACCOUNT_DETAIL) {
    return "no-account";
  }
  if (error.status >= 400 && error.status < 500) {
    return "refused";
  }
  return "unexpected";
}

export function failureForOutcome(
  outcome: GoogleCallbackOutcome
): GoogleSignInFailure {
  return outcome === "no-account" ? "no-account" : "failed";
}

export function parseGoogleFailure(value: string | null): GoogleSignInFailure {
  return value === "no-account" ? "no-account" : "failed";
}
