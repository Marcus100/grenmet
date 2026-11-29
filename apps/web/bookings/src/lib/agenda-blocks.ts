// Blocked time on the agenda: which time-off rows belong to which day, and how
// they sit in a day's list next to bookings. No I/O, so the rules are testable
// alone and the server page and client components can share them.
//
// A block is a `time_off` exception. `extra_hours` opens time, so it is not a
// block and the agenda leaves it out.

import type {
  BookingAgendaItem,
  BookingExceptionPublic,
} from "@barrelsgd/api-client";
import { addDays, localDay } from "@barrelsgd/bookings-web/lib/booking-format";
import { zonedToUtcIso } from "@/lib/studio-view";

export interface BlockBounds {
  endsBefore: string;
  startsFrom: string;
}

/** The UTC instants that bound whole business-clock days `from` to `to` (inclusive). */
export function blockBounds(
  from: string,
  to: string,
  zone: string
): BlockBounds {
  return {
    startsFrom: zonedToUtcIso(from, "00:00", zone),
    endsBefore: zonedToUtcIso(addDays(to, 1), "00:00", zone),
  };
}

/** Only `time_off` rows are blocks; extra hours are not shown as blocked time. */
export function onlyBlocks(
  exceptions: BookingExceptionPublic[]
): BookingExceptionPublic[] {
  return exceptions.filter((item) => item.kind === "time_off");
}

/**
 * The business-clock day of a block's last moment. A block that ends at
 * midnight belongs to the day before, so the last instant is one ms earlier.
 */
function lastDay(block: BookingExceptionPublic, zone: string): string {
  return localDay(new Date(Date.parse(block.ends_at) - 1), zone);
}

/** Blocks that touch each day in `days`, earliest first. A block over several days appears on each. */
export function blocksByDay(
  exceptions: BookingExceptionPublic[],
  days: string[],
  zone: string
): Map<string, BookingExceptionPublic[]> {
  const blocks = onlyBlocks(exceptions);
  const byDay = new Map<string, BookingExceptionPublic[]>();
  for (const day of days) {
    const touching = blocks
      .filter(
        (block) =>
          localDay(block.starts_at, zone) <= day && day <= lastDay(block, zone)
      )
      .sort(byStart);
    byDay.set(day, touching);
  }
  return byDay;
}

function byStart(a: { starts_at: string }, b: { starts_at: string }): number {
  return Date.parse(a.starts_at) - Date.parse(b.starts_at);
}

export type DayEntry =
  | { item: BookingAgendaItem; kind: "booking" }
  | { item: BookingExceptionPublic; kind: "block" };

/** A day's bookings and blocks in one list, in start-time order. */
export function mergeDayEntries(
  bookings: BookingAgendaItem[],
  blocks: BookingExceptionPublic[]
): DayEntry[] {
  const entries: DayEntry[] = [
    ...bookings.map((item) => ({ item, kind: "booking" as const })),
    ...blocks.map((item) => ({ item, kind: "block" as const })),
  ];
  return entries.sort(
    (a, b) => Date.parse(a.item.starts_at) - Date.parse(b.item.starts_at)
  );
}
