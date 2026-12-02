/** The word the person types to confirm. Shown on the page, checked on the server too. */
export const DELETE_CONFIRMATION = "DELETE";

export type DeleteAccountState =
  | { readonly status: "idle" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "deleted" };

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
