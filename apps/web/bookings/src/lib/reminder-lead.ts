// When the customer's reminder email goes out before an appointment (#1377).
// The API takes only these four values and refuses anything else; 24 is the
// default and what every business had before the choice existed.

import type { BookingProfilePublicPropertiesReminderLeadHoursEnum } from "@barrelsgd/api-client";
import type { Checked } from "@/lib/request-hygiene";

export type ReminderLeadHours =
  BookingProfilePublicPropertiesReminderLeadHoursEnum;

export const REMINDER_LEAD_DEFAULT: ReminderLeadHours = 24;

export const REMINDER_LEAD_CHOICES: readonly {
  value: ReminderLeadHours;
  label: string;
}[] = [
  { value: 2, label: "2 hours before" },
  { value: 12, label: "12 hours before" },
  { value: 24, label: "24 hours before" },
  { value: 48, label: "48 hours before" },
];

export const REMINDER_LEAD_INVALID =
  "Choose when the reminder goes out: 2, 12, 24 or 48 hours before.";

/** The chosen lead time from the form, or the plain refusal. */
export function checkReminderLead(text: string): Checked<ReminderLeadHours> {
  const choice = REMINDER_LEAD_CHOICES.find(
    (option) => String(option.value) === text.trim()
  );
  return choice
    ? { ok: true, value: choice.value }
    : { ok: false, message: REMINDER_LEAD_INVALID };
}
