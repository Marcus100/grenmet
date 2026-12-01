import type { ExternalCalendarFeedPublic } from "@barrelsgd/api-client";
import { describe, expect, it } from "vitest";
import { apiError } from "@/test/studio";
import {
  calendarFailure,
  feedErrorMessage,
  feedStatus,
  hostOf,
  invalidEventsMessage,
  LIMIT_REACHED_MESSAGE,
  lastReadLabel,
  needsHttpsHint,
  REFRESH_COOLDOWN_MESSAGE,
} from "./external-calendar";

const RE_NOT_ONE_WE_CAN_READ = /not one we can read/u;
const RE_COULD_NOT_REACH = /could not reach/u;
const RE_NOT_A_CALENDAR = /not a calendar/u;
const RE_LAST_READ_FAILED = /last read failed/u;
const RE_PATTERN = /8/u;
const RE_REMOVE_THE_CURRENT_CALENDAR_FIRST_2 =
  /Remove the current calendar first/u;
const RE_TOO_MANY_REQUESTS = /Too many requests/u;
const RE_SECRET_EXAMPLE = /secret\.example/u;
const RE_ONE_EVENT_IN_THIS_CALENDAR =
  /^1 event in this calendar could not be read/u;
const RE_EVENTS_IN_THIS_CALENDAR =
  /^3 events in this calendar could not be read, so their times are not blocked\. Check those events in your calendar app/u;
const RE_REFRESH_NOW = /use Refresh now\.$/u;
const RE_INTERNAL_TERMS = /invalid|ICS|API/u;
const RE_ASK_A_MANAGER = /^3 events .* Ask someone who manages this calendar/u;
const RE_REFRESH = /Refresh/u;

const RE_REMOVE_THE_CURRENT_CALENDAR_FIRST =
  RE_REMOVE_THE_CURRENT_CALENDAR_FIRST_2;

const FEED_ID = "66666666-6666-4666-8666-666666666666";
const PROVIDER_ID = "33333333-3333-4333-8333-333333333333";

function feed(
  overrides: Partial<ExternalCalendarFeedPublic> = {}
): ExternalCalendarFeedPublic {
  return {
    id: FEED_ID,
    provider_id: PROVIDER_ID,
    url_masked: "calendar.example.com",
    enabled: true,
    stale_after_minutes: 60,
    last_attempt_at: "2026-11-30T12:00:00Z",
    last_success_at: "2026-11-30T12:00:00Z",
    last_error: null,
    recurring_skipped: 0,
    invalid_events: 0,
    stale: false,
    created_at: "2026-11-01T09:00:00Z",
    ...overrides,
  };
}

describe("feedStatus", () => {
  it("is off when the feed is disabled, whatever it last read", () => {
    expect(
      feedStatus(feed({ enabled: false, last_error: "fetch_failed" }))
    ).toBe("off");
  });

  it("is an error when the last read failed", () => {
    expect(feedStatus(feed({ last_error: "not_calendar" }))).toBe("error");
  });

  it("is never read yet before the first successful read", () => {
    expect(
      feedStatus(feed({ last_success_at: null, last_attempt_at: null }))
    ).toBe("never_read");
  });

  it("is stale when the last successful read is older than its window", () => {
    expect(feedStatus(feed({ stale: true }))).toBe("stale");
  });

  it("is ok after a recent successful read", () => {
    expect(feedStatus(feed())).toBe("ok");
  });
});

describe("feedErrorMessage", () => {
  it("names each documented code in plain words", () => {
    expect(feedErrorMessage("unsafe_url")).toMatch(RE_NOT_ONE_WE_CAN_READ);
    expect(feedErrorMessage("fetch_failed")).toMatch(RE_COULD_NOT_REACH);
    expect(feedErrorMessage("not_calendar")).toMatch(RE_NOT_A_CALENDAR);
  });

  it("gives the generic line for a code it does not know", () => {
    expect(feedErrorMessage("something_new")).toMatch(RE_LAST_READ_FAILED);
  });

  it("is null when there is no error", () => {
    expect(feedErrorMessage(null)).toBeNull();
    expect(feedErrorMessage(undefined)).toBeNull();
    expect(feedErrorMessage("")).toBeNull();
  });
});

describe("hostOf", () => {
  it("keeps the host and drops any path or query", () => {
    expect(hostOf("calendar.example.com")).toBe("calendar.example.com");
    expect(hostOf("https://calendar.example.com/feed/secret-token?k=1")).toBe(
      "calendar.example.com"
    );
    expect(hostOf("calendar.example.com/feed/secret-token")).toBe(
      "calendar.example.com"
    );
  });
});

describe("needsHttpsHint", () => {
  it("hints for a non-https address and not for an empty field", () => {
    expect(needsHttpsHint("http://calendar.example.com/x")).toBe(true);
    expect(needsHttpsHint("webcal://calendar.example.com/x")).toBe(true);
    expect(needsHttpsHint("   ")).toBe(false);
    expect(needsHttpsHint("https://calendar.example.com/x")).toBe(false);
  });
});

describe("lastReadLabel", () => {
  it("formats the last success on the business clock", () => {
    const label = lastReadLabel(
      { last_success_at: "2026-11-30T12:00:00Z" },
      "America/Grenada"
    );
    expect(label).toBeTruthy();
    expect(label).toMatch(RE_PATTERN);
  });

  it("is null when the calendar has never been read", () => {
    expect(
      lastReadLabel({ last_success_at: null }, "America/Grenada")
    ).toBeNull();
  });
});

describe("calendarFailure", () => {
  it("names the cooldown when a refresh is refused with 409", () => {
    const failure = calendarFailure(
      apiError(409, { detail: "This calendar was refreshed a moment ago" }),
      "refresh"
    );
    expect(failure.kind).toBe("conflict");
    expect(failure.message).toBe(REFRESH_COOLDOWN_MESSAGE);
  });

  it("names the limit when the 409 carries EXTERNAL_CALENDAR_LIMIT", () => {
    const failure = calendarFailure(
      apiError(409, {
        detail: "An organisation can connect at most 50 external calendars",
        code: "EXTERNAL_CALENDAR_LIMIT",
      }),
      "connect"
    );
    expect(failure.message).toBe(LIMIT_REACHED_MESSAGE);
  });

  it("names the limit from its detail when no code is sent", () => {
    const failure = calendarFailure(
      apiError(409, {
        detail: "An organisation can connect at most 50 external calendars",
      }),
      "connect"
    );
    expect(failure.message).toBe(LIMIT_REACHED_MESSAGE);
  });

  it("says a provider already has one calendar for any other connect 409", () => {
    const failure = calendarFailure(
      apiError(409, {
        detail: "This provider already has an external calendar",
      }),
      "connect"
    );
    expect(failure.message).toBe(
      "This provider already has a calendar connected."
    );
    expect(failure.nextStep).toMatch(RE_REMOVE_THE_CURRENT_CALENDAR_FIRST);
  });

  it("refuses a member with the admin line, and a missing feed plainly", () => {
    expect(calendarFailure(apiError(403), "change")).toMatchObject({
      kind: "forbidden",
      message: "You need admin access to change calendars.",
    });
    expect(calendarFailure(apiError(404), "remove")).toMatchObject({
      kind: "not_found",
      message: "That calendar is no longer connected.",
    });
  });

  it("asks for a link that is an address when a connect is refused as invalid", () => {
    expect(calendarFailure(apiError(422), "connect")).toMatchObject({
      kind: "invalid",
      message: "That address does not look like a calendar link.",
    });
    expect(calendarFailure(apiError(422), "change")).toMatchObject({
      kind: "invalid",
      message: "That change was not accepted.",
    });
  });

  it("asks to wait on 429 and gives a generic line for a server fault", () => {
    expect(calendarFailure(apiError(429), "refresh").message).toMatch(
      RE_TOO_MANY_REQUESTS
    );
    expect(calendarFailure(apiError(500), "connect")).toMatchObject({
      kind: "unavailable",
      message: "We could not save that calendar change.",
    });
  });

  it("sends a session that has ended to the signed-out state", () => {
    expect(calendarFailure(apiError(401), "change").kind).toBe("signed_out");
  });

  it("rethrows anything that is not an API response", () => {
    expect(() => calendarFailure(new Error("network"), "change")).toThrow(
      "network"
    );
  });

  it("never puts the API detail text into the message", () => {
    const failure = calendarFailure(
      apiError(500, { detail: "https://secret.example.com/path" }),
      "connect"
    );
    expect(JSON.stringify(failure)).not.toMatch(RE_SECRET_EXAMPLE);
  });
});

describe("invalidEventsMessage", () => {
  it("says how many events were skipped, in the singular and plural", () => {
    expect(invalidEventsMessage(1)).toMatch(RE_ONE_EVENT_IN_THIS_CALENDAR);
    expect(invalidEventsMessage(3)).toMatch(RE_EVENTS_IN_THIS_CALENDAR);
  });

  it("tells the provider what to do, and names no internal terms", () => {
    expect(invalidEventsMessage(3)).toMatch(RE_REFRESH_NOW);
    expect(invalidEventsMessage(3)).not.toMatch(RE_INTERNAL_TERMS);
  });

  it("tells someone without a Refresh button to ask, not to refresh", () => {
    const message = invalidEventsMessage(3, false);
    expect(message).toMatch(RE_ASK_A_MANAGER);
    expect(message).not.toMatch(RE_REFRESH);
  });
});
