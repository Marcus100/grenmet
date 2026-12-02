/** The word the person types to confirm. Shown on the page, checked on the server too. */
export const DELETE_CONFIRMATION = "DELETE";

/** The API's stable code for "sign in again first" (a sign-in older than 10 minutes). */
export const RECENT_SIGN_IN_REQUIRED_CODE = "recent_sign_in_required";

/**
 * `/auth/reauth` could not end every session (#2365), so it sent the person
 * back to the delete page, still signed in, with this fixed notice code.
 */
export const SIGN_OUT_FAILED_NOTICE = "sign-out-failed";

/** The delete page's `?notice=` sentences. Unknown codes show nothing. */
export const DELETE_PAGE_NOTICES: Readonly<Record<string, string>> = {
  [SIGN_OUT_FAILED_NOTICE]: "We could not sign you out everywhere. Try again.",
};

/** Form field names, shared by the form and the server action. */
export const CONFIRM_FIELD = "confirmation";
export const ERASE_FIELD = "erase_business_contacts";

/**
 * What the form shows after a try. A successful deletion never comes back as a
 * state: the action redirects to the public `/account-deleted` page.
 */
export type DeleteAccountState =
  | { readonly status: "idle" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "reauth"; readonly message: string };

export const DELETE_IDLE: DeleteAccountState = { status: "idle" };

/** Exact, after trimming spaces: "delete" or "DELETE it" do not count. */
export function isDeleteConfirmed(typed: string): boolean {
  return typed.trim() === DELETE_CONFIRMATION;
}

/** What is removed when the account is deleted (ADR-0058 section 7). */
export const REMOVED = [
  "Your name, email address, phone number and photo. Your account is closed and cannot be signed in to again.",
  "Every sign-in on every device, your password, two-step sign-in and recovery codes, and Google sign-in.",
  "Your roles, app access and organisation memberships. Invitations sent to you are withdrawn.",
  "Your notifications and notification preferences, and any mailing list you joined.",
  "Open reward redemption codes.",
] as const;

/** What is kept, and why. */
export const KEPT = [
  "An anonymous record that the account existed, so bookings, tickets, rewards and the audit trail stay consistent. It carries no name, email or phone number.",
  "Each business you booked or bought from keeps its own record of you, no longer linked to your account, unless you ask below for those records to be erased too.",
  "If you worked for an organisation on Barrels: employment, pay, leave and attendance records, which the law requires. Your date of birth and address are kept with them for six years after the employment ended; other contact details are removed.",
] as const;
