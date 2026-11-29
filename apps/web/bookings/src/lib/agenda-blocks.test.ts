import type {
  BookingAgendaItem,
  BookingExceptionPublic,
} from "@barrelsgd/api-client";
import { describe, expect, it } from "vitest";
import {
  blockBounds,
  blocksByDay,
  mergeDayEntries,
  onlyBlocks,
} from "./agenda-blocks";

// America/Grenada is UTC-4 all year: 09:00 local is 13:00 UTC.
const ZONE = "America/Grenada";
const LEAVE = "55555555-5555-4555-8555-555555555555";
const OTHER = "66666666-6666-4666-8666-666666666666";
const PROVIDER = "33333333-3333-4333-8333-333333333333";

function block(
  overrides: Partial<BookingExceptionPublic> = {}
): BookingExceptionPublic {
  return {
    id: LEAVE,
    provider_id: PROVIDER,
    kind: "time_off",
    starts_at: "2026-11-20T13:00:00Z",
    ends_at: "2026-11-20T14:00:00Z",
    reason: null,
    ...overrides,
  };
}

function booking(starts: string): BookingAgendaItem {
  return { id: starts, starts_at: starts } as unknown as BookingAgendaItem;
}

describe("blockBounds", () => {
  it("covers whole business-clock days, end exclusive", () => {
    expect(blockBounds("2026-11-20", "2026-11-20", ZONE)).toEqual({
      startsFrom: "2026-11-20T04:00:00.000Z",
      endsBefore: "2026-11-21T04:00:00.000Z",
    });
  });

  it("spans a week from Monday to the day after Sunday", () => {
    const bounds = blockBounds("2026-11-16", "2026-11-22", ZONE);
    expect(bounds.startsFrom).toBe("2026-11-16T04:00:00.000Z");
    expect(bounds.endsBefore).toBe("2026-11-23T04:00:00.000Z");
  });
});

describe("onlyBlocks", () => {
  it("leaves out extra hours, which open time rather than block it", () => {
    const rows = [block(), block({ id: OTHER, kind: "extra_hours" })];
    expect(onlyBlocks(rows).map((row) => row.id)).toEqual([LEAVE]);
  });
});

describe("blocksByDay", () => {
  it("puts a block on the day it starts", () => {
    const byDay = blocksByDay([block()], ["2026-11-20", "2026-11-21"], ZONE);
    expect(byDay.get("2026-11-20")).toHaveLength(1);
    expect(byDay.get("2026-11-21")).toHaveLength(0);
  });

  it("shows a block over several days on each day it touches", () => {
    const multi = block({
      starts_at: "2026-11-20T13:00:00Z",
      ends_at: "2026-11-22T21:00:00Z",
    });
    const byDay = blocksByDay(
      [multi],
      ["2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"],
      ZONE
    );
    expect(byDay.get("2026-11-19")).toHaveLength(0);
    expect(byDay.get("2026-11-20")).toHaveLength(1);
    expect(byDay.get("2026-11-21")).toHaveLength(1);
    expect(byDay.get("2026-11-22")).toHaveLength(1);
  });

  it("does not put a block that ends exactly at local midnight on the next day", () => {
    // 00:00 local on 21 Nov is 04:00 UTC: the block is all of 20 Nov.
    const overnight = block({
      starts_at: "2026-11-20T13:00:00Z",
      ends_at: "2026-11-21T04:00:00Z",
    });
    const byDay = blocksByDay([overnight], ["2026-11-20", "2026-11-21"], ZONE);
    expect(byDay.get("2026-11-20")).toHaveLength(1);
    expect(byDay.get("2026-11-21")).toHaveLength(0);
  });

  it("sorts a day's blocks earliest first", () => {
    const late = block({
      id: OTHER,
      starts_at: "2026-11-20T18:00:00Z",
      ends_at: "2026-11-20T19:00:00Z",
    });
    const byDay = blocksByDay([late, block()], ["2026-11-20"], ZONE);
    expect(byDay.get("2026-11-20")?.map((row) => row.id)).toEqual([
      LEAVE,
      OTHER,
    ]);
  });
});

describe("mergeDayEntries", () => {
  it("interleaves bookings and blocks by start time, keeping each kind", () => {
    const entries = mergeDayEntries(
      [booking("2026-11-20T15:00:00Z"), booking("2026-11-20T12:00:00Z")],
      [block()]
    );
    expect(
      entries.map((entry) => `${entry.kind}:${entry.item.starts_at}`)
    ).toEqual([
      "booking:2026-11-20T12:00:00Z",
      "block:2026-11-20T13:00:00Z",
      "booking:2026-11-20T15:00:00Z",
    ]);
  });
});
