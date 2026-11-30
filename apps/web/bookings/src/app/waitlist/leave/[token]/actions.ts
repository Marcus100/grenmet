"use server";

import { ResponseError } from "@barrelsgd/api-client";
import { redirect } from "next/navigation";
import { leaveWaitlist } from "@/lib/booking-api";
import { reportError } from "@/lib/report-error";

/** Signed leave links: URL-safe characters and dots, the same shape as other links. */
const TOKEN = /^[A-Za-z0-9._-]{16,400}$/u;

/**
 * Close the waitlist entry, then show the outcome on a page that carries no token,
 * so the link never ends up in a history entry or a Referer. Only this form
 * changes anything: a visit to the page (or a mail scanner opening the link) does
 * not.
 */
export async function leaveWaitlistAction(token: string): Promise<never> {
  if (!TOKEN.test(token)) {
    redirect("/waitlist/leave/done?result=gone");
  }
  let result = "left";
  try {
    await leaveWaitlist(token);
  } catch (error) {
    // Unknown, expired and tampered links read the same to the visitor, and are
    // not errors to report. Anything else (the API down) is reported by status
    // only: the request URL carries the token, so the error itself is never sent.
    result = "gone";
    if (!(ResponseError.is(error) && error.response.status === 404)) {
      reportError(
        new Error(
          `waitlist leave failed: ${ResponseError.is(error) ? error.response.status : "no response"}`
        ),
        "waitlist-leave"
      );
    }
  }
  redirect(`/waitlist/leave/done?result=${result}`);
}
