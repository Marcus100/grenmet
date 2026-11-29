// Blocked time on the agenda: which time-off rows belong to which day, the part
// of a block that falls on each day, which existing bookings a new block would
// overlap, and how a day's list mixes bookings and blocks. No I/O, so the rules
// are testable alone and the server page and client components can share them.
//
// A block is a `time_off` exception. `extra_hours` opens time, so it is not a
// block and the agenda leaves it out. Creating a block stops new bookings only;
// it never moves or cancels an existing one.

import type {
  BookingAgendaItem,
  BookingExceptionPublic,
} from "@barrelsgd/api-client";
import {
  addDays,
  formatTime,
  localDay,
} from "@barrelsgd/bookings-web/lib/booking-format";
import { zonedToUtcIso } from "@/lib/studio-view";
import { timeOffWindow } from "@/lib/time-off";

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

function byStart(a: { starts_at: string }, b: { starts_at: string }): number {
  return Date.parse(a.starts_at) - Date.parse(b.starts_at);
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

/**
 * The part of a block that falls on one business-clock day. A block that
 * starts before the day has no start time on it; one that ends after the day
 * has no end time. A block that starts at midnight or ends at the next
 * midnight is open at that edge, so it reads as "all day" rather than "12:00 AM".
 */
export type BlockPart =
  | { kind: "all" }
  | { kind: "from"; time: string }
  | { kind: "until"; time: string }
  | { kind: "between"; from: string; until: string };

export function blockPartOn(
  block: BookingExceptionPublic,
  day: string,
  zone: string
): BlockPart {
  const dayStart = Date.parse(zonedToUtcIso(day, "00:00", zone));
  const dayEnd = Date.parse(zonedToUtcIso(addDays(day, 1), "00:00", zone));
  const from =
    Date.parse(block.starts_at) > dayStart
      ? formatTime(block.starts_at, zone)
      : null;
  const until =
    Date.parse(block.ends_at) < dayEnd ? formatTime(block.ends_at, zone) : null;
  if (from && until) {
    return { kind: "between", from, until };
  }
  if (from) {
    return { kind: "from", time: from };
  }
  if (until) {
    return { kind: "until", time: until };
  }
  return { kind: "all" };
}

/** The words for a block's part of a day: "All day", "From 6:00 PM", "Until 9:00 AM" or a range. */
export function blockPartLabel(part: BlockPart): string {
  switch (part.kind) {
    case "all":
      return "All day";
    case "from":
      return `From ${part.time}`;
    case "until":
      return `Until ${part.time}`;
    case "between":
      return `${part.from} to ${part.until}`;
    default:
      return "";
  }
}

/** The fields of a booking that an overlap check needs. Nothing personal beyond the name the agenda already shows. */
export type BlockBooking = Pick<
  BookingAgendaItem,
  | "customer_name"
  | "ends_at"
  | "id"
  | "provider_id"
  | "service_name"
  | "starts_at"
  | "status"
>;

/**
 * Existing bookings for one person that the typed window (business clock)
 * overlaps. A cancelled booking does not count. Overlaps are listed only; a
 * block never moves or cancels them.
 */
export function overlappingBookings(
  bookings: BlockBooking[],
  providerId: string,
  startLocal: string,
  endLocal: string,
  zone: string
): BlockBooking[] {
  const window = timeOffWindow(startLocal, endLocal, zone);
  if (!window.ok) {
    return [];
  }
  const from = Date.parse(window.startsAt);
  const to = Date.parse(window.endsAt);
  return bookings
    .filter(
      (booking) =>
        booking.provider_id === providerId &&
        booking.status !== "cancelled" &&
        Date.parse(booking.starts_at) < to &&
        Date.parse(booking.ends_at) > from
    )
    .sort(byStart);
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
