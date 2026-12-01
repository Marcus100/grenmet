// The storefront's day links (#2054): the waitlist email's `?service=&date=`
// opens the times step on that day, and the flow's own `?day=` only remembers
// the day. Kept out of the page file: Next reads only the page's own exports.

import { dayParam } from "@barrelsgd/bookings-web/lib/booking-link";

export interface DayLinks {
  /** The day to start with (YYYY-MM-DD), or undefined. */
  initialDay: string | undefined;
  /** True when the link names a day for a linked service: open on the times. */
  initialOnTimes: boolean;
}

/**
 * `?date=` is the waitlist's day (it also opens the times step, given a
 * service); otherwise `?day=` is used as before.
 */
export function storefrontDayLinks(
  query: Record<string, string | string[] | undefined>,
  serviceId: string | undefined
): DayLinks {
  // The day the visitor chose (`?day=`, written by the flow) wins over the
  // waitlist email's date: a reload must restore the choice, not the old link.
  const chosenDay = dayParam(query.day);
  const linkedDay = dayParam(query.date);
  return {
    initialDay: chosenDay ?? linkedDay,
    initialOnTimes: Boolean(linkedDay && !chosenDay && serviceId),
  };
}
