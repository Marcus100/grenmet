/**
 * The pages that may ask for a fresh sign-in through `/auth/reauth`. A fixed
 * list: the form sends one of these, anything else falls back to the first.
 *
 * - `/delete-account`: deletion needs a sign-in from the last 10 minutes.
 * - `/notifications`, `/security`: staff whose session lacks the authenticator
 *   check (#2366). Ending every session makes the next sign-in ask for it.
 */
export const REAUTH_RETURN_PATHS = [
  "/delete-account",
  "/notifications",
  "/security",
] as const;

export type ReauthReturnPath = (typeof REAUTH_RETURN_PATHS)[number];

/** The form field that names the page to come back to. */
export const REAUTH_RETURN_FIELD = "returnTo";

const DEFAULT_RETURN_PATH: ReauthReturnPath = "/delete-account";

function isReauthReturnPath(value: unknown): value is ReauthReturnPath {
  return REAUTH_RETURN_PATHS.some((path) => path === value);
}

/** The page to come back to: an exact listed path, else the delete page. */
export function reauthReturnPath(value: unknown): ReauthReturnPath {
  return isReauthReturnPath(value) ? value : DEFAULT_RETURN_PATH;
}

/**
 * The privileged-MFA refusal (403) for staff with no authenticator at all. The
 * API puts this stable code at the end of its sentence; a fresh sign-in cannot
 * fix it, setting one up in Security can.
 */
export const MFA_ENROLMENT_REQUIRED_CODE = "mfa_enrolment_required";
