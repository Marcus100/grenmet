"use server";

import { redirect } from "next/navigation";
import { stopRebookReminder } from "@/lib/booking-api";

/** Signed stop tokens and legacy manage tokens: URL-safe characters and dots. */
const TOKEN = /^[A-Za-z0-9._-]{16,100}$/u;

/**
 * Switch the reminders off, then show the outcome on the same page. A plain visit
 * (or a mail scanner opening the link) changes nothing: only this form does.
 */
export async function stopReminderAction(token: string): Promise<never> {
  if (!TOKEN.test(token)) {
    redirect(`/reminders/stop/${encodeURIComponent(token)}?result=gone`);
  }
  let result = "stopped";
  try {
    await stopRebookReminder(token);
  } catch {
    // Expired, unknown and failed all read the same to the visitor.
    result = "gone";
  }
  redirect(`/reminders/stop/${token}?result=${result}`);
}
