import type { ExternalCalendarFeedPublic } from "@barrelsgd/api-client";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  connectExternalCalendarAction: vi.fn(),
  refreshExternalCalendarAction: vi.fn(),
  removeExternalCalendarAction: vi.fn(),
  setExternalCalendarEnabledAction: vi.fn(),
}));
vi.mock(
  "@/app/studio/[orgSlug]/settings/external-calendar-actions",
  () => actions
);

import { ExternalCalendarSection } from "./external-calendar-section";

const RE_CALENDAR_LINKS_START_WITH_HTTPS =
  /Calendar links start with https:\/\//u;
const RE_SECRET = /secret/u;
const RE_CALENDAR_LINKS_START_WITH_HTTPS_2 = /Calendar links start with https/u;
const RE_CONNECTED_CALENDARS_COULD_NOT_BE =
  /Connected calendars could not be loaded/u;
const RE_ACUITY_SCHEDULING = /Acuity Scheduling/u;
const RE_GOOGLE_CALENDAR_HELP = /^Google Calendar: open/u;
const RE_APPLE_CALENDAR_ON_A_MAC = /Apple Calendar on a Mac/u;
const RE_LAST_READ_BUSINESS_CLOCK_AMERICA =
  /Last read .* \(business clock, America\/Grenada\)/u;
const RE_BUSY_TIMES_FROM_THE_LAST =
  /Busy times from the last read still block bookings/u;
const RE_NOT_ONE_WE_CAN_READ = /not one we can read/u;
const RE_COULD_NOT_REACH_THIS_CALENDAR = /could not reach this calendar/u;
const RE_NOT_A_CALENDAR = /not a calendar/u;
const RE_LAST_READ_FAILED = /last read failed/u;
const RE_REPEATING_EVENTS_AFTER_THE_FIRST = /Repeating events after the first/u;
const RE_SECRET_TOKEN = /secret-token/u;
const RE_FEED = /\/feed/u;
const RE_YOU_CAN_REFRESH_IT_AGAIN =
  /You can refresh it again in about a minute/u;

const PROVIDER = "33333333-3333-4333-8333-333333333333";
const FEED = "66666666-6666-4666-8666-666666666666";
const ORG = "sea-salt";
const ZONE = "America/Grenada";

function feed(
  overrides: Partial<ExternalCalendarFeedPublic> = {}
): ExternalCalendarFeedPublic {
  return {
    id: FEED,
    provider_id: PROVIDER,
    url_masked: "calendar.example.com",
    enabled: true,
    stale_after_minutes: 60,
    last_attempt_at: "2026-11-30T12:00:00Z",
    last_success_at: "2026-11-30T12:00:00Z",
    last_error: null,
    recurring_skipped: 0,
    stale: false,
    created_at: "2026-11-01T09:00:00Z",
    ...overrides,
  };
}

function section(
  overrides: Partial<Parameters<typeof ExternalCalendarSection>[0]> = {}
) {
  return render(
    <ExternalCalendarSection
      editable
      feed={null}
      orgSlug={ORG}
      providerId={PROVIDER}
      zone={ZONE}
      {...overrides}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  actions.connectExternalCalendarAction.mockImplementation(async () => ({
    status: "idle",
  }));
  actions.refreshExternalCalendarAction.mockImplementation(async () => ({
    status: "idle",
  }));
  actions.removeExternalCalendarAction.mockImplementation(async () => ({
    status: "idle",
  }));
  actions.setExternalCalendarEnabledAction.mockImplementation(async () => ({
    status: "idle",
  }));
});

describe("empty state and connect form", () => {
  it("says no calendar is connected and offers the link field for an owner", () => {
    section();
    expect(screen.getByText("No calendar connected")).toBeInTheDocument();
    const input = screen.getByLabelText("Calendar link (ICS)");
    expect(input).toHaveAttribute("type", "url");
    expect(input).toHaveAttribute("autocomplete", "off");
    expect(
      screen.getByRole("button", { name: "Connect calendar" })
    ).toBeInTheDocument();
  });

  it("tells a member who can connect, with no form", () => {
    section({ editable: false });
    expect(
      screen.getByText("An owner or admin can connect a calendar here.")
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Calendar link (ICS)")).toBeNull();
  });

  it("hints at https only, and never shows the typed address back", () => {
    section();
    const input = screen.getByLabelText("Calendar link (ICS)");
    fireEvent.change(input, {
      target: { value: "http://calendar.example.com/feed/secret" },
    });
    expect(
      screen.getByText(RE_CALENDAR_LINKS_START_WITH_HTTPS)
    ).toBeInTheDocument();
    expect(screen.queryByText(RE_SECRET)).toBeNull();

    fireEvent.change(input, {
      target: { value: "https://calendar.example.com/feed" },
    });
    expect(screen.queryByText(RE_CALENDAR_LINKS_START_WITH_HTTPS_2)).toBeNull();
  });

  it("says the list could not be loaded instead of hiding the section", () => {
    section({ unavailable: true });
    expect(
      screen.getByText(RE_CONNECTED_CALENDARS_COULD_NOT_BE)
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Calendar link (ICS)")).toBeNull();
    expect(
      screen.getByRole("heading", { name: "External calendar" })
    ).toBeInTheDocument();
  });

  it("keeps the where-to-find help for every provider tool", () => {
    section();
    expect(
      screen.getByText("Where to find the calendar link")
    ).toBeInTheDocument();
    expect(screen.getByText(RE_ACUITY_SCHEDULING)).toBeInTheDocument();
    expect(screen.getByText(RE_GOOGLE_CALENDAR_HELP)).toBeInTheDocument();
    expect(screen.getByText(RE_APPLE_CALENDAR_ON_A_MAC)).toBeInTheDocument();
  });
});

describe("feed status", () => {
  it("shows Up to date after a recent read", () => {
    section({ feed: feed() });
    expect(screen.getByText("Up to date")).toBeInTheDocument();
    expect(
      screen.getByText(RE_LAST_READ_BUSINESS_CLOCK_AMERICA)
    ).toBeInTheDocument();
  });

  it("explains a stale calendar and that busy times keep blocking", () => {
    section({ feed: feed({ stale: true }) });
    expect(screen.getByText("Out of date")).toBeInTheDocument();
    expect(screen.getByText(RE_BUSY_TIMES_FROM_THE_LAST)).toBeInTheDocument();
  });

  it("shows the error wording for each code", () => {
    const cases: [string, RegExp][] = [
      ["unsafe_url", RE_NOT_ONE_WE_CAN_READ],
      ["fetch_failed", RE_COULD_NOT_REACH_THIS_CALENDAR],
      ["not_calendar", RE_NOT_A_CALENDAR],
      ["weird_code", RE_LAST_READ_FAILED],
    ];
    for (const [code, text] of cases) {
      const { unmount } = section({ feed: feed({ last_error: code }) });
      expect(screen.getByText("Could not read")).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(text);
      unmount();
    }
  });

  it("says it has never been read when there is no successful read yet", () => {
    section({
      feed: feed({ last_success_at: null, last_attempt_at: null }),
    });
    expect(screen.getByText("Not read yet")).toBeInTheDocument();
    expect(screen.getByText("Not read yet.")).toBeInTheDocument();
  });

  it("shows Off for a disabled feed", () => {
    section({ feed: feed({ enabled: false }) });
    expect(screen.getByText("Off")).toBeInTheDocument();
  });

  it("warns about skipped repeating events only when there are some", () => {
    const { unmount } = section({ feed: feed({ recurring_skipped: 3 }) });
    expect(
      screen.getByText(
        "Repeating events after the first are not blocked yet; block them with time off."
      )
    ).toBeInTheDocument();
    unmount();
    section({ feed: feed({ recurring_skipped: 0 }) });
    expect(screen.queryByText(RE_REPEATING_EVENTS_AFTER_THE_FIRST)).toBeNull();
  });
});

describe("the address", () => {
  it("shows only the host, even if a path reached the page", () => {
    const { container } = section({
      feed: feed({
        url_masked: "calendar.example.com/feed/secret-token-01",
      }),
    });
    expect(screen.getByText("calendar.example.com")).toBeInTheDocument();
    expect(container.textContent ?? "").not.toMatch(RE_SECRET_TOKEN);
    expect(container.textContent ?? "").not.toMatch(RE_FEED);
  });
});

describe("owner controls", () => {
  it("switches the feed by submitting its action with the next value", async () => {
    section({ feed: feed({ enabled: true }) });
    const toggle = screen.getByRole("switch");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(actions.setExternalCalendarEnabledAction).toHaveBeenCalledWith(
        ORG,
        FEED,
        false,
        expect.anything(),
        expect.anything()
      )
    );
  });

  it("refreshes now with the feed id", async () => {
    section({ feed: feed() });
    fireEvent.click(screen.getByRole("button", { name: "Refresh now" }));
    await waitFor(() =>
      expect(actions.refreshExternalCalendarAction).toHaveBeenCalledWith(
        ORG,
        FEED,
        expect.anything(),
        expect.anything()
      )
    );
  });

  it("shows the cooldown message when a refresh comes back as 409", async () => {
    actions.refreshExternalCalendarAction.mockImplementation(async () => ({
      status: "error",
      kind: "conflict",
      message:
        "This calendar was read a moment ago. You can refresh it again in about a minute.",
      nextStep: "Wait about a minute, then refresh again.",
    }));
    section({ feed: feed() });
    fireEvent.click(screen.getByRole("button", { name: "Refresh now" }));
    expect(
      await screen.findByText(RE_YOU_CAN_REFRESH_IT_AGAIN)
    ).toBeInTheDocument();
  });

  it("asks before removing, and removes only on the confirm button", async () => {
    section({ feed: feed() });
    fireEvent.click(screen.getByRole("button", { name: "Remove calendar" }));
    expect(screen.getByText("Remove this calendar?")).toBeInTheDocument();
    expect(actions.removeExternalCalendarAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(screen.queryByText("Remove this calendar?")).toBeNull();
    expect(actions.removeExternalCalendarAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove calendar" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove calendar" }));
    await waitFor(() =>
      expect(actions.removeExternalCalendarAction).toHaveBeenCalledWith(
        ORG,
        FEED,
        expect.anything(),
        expect.anything()
      )
    );
  });
});

describe("read-only role", () => {
  it("shows the status and last read, with no switch, refresh or remove", () => {
    section({ editable: false, feed: feed({ recurring_skipped: 2 }) });
    expect(screen.getByText("Up to date")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh now" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Remove calendar" })
    ).toBeNull();
    expect(
      screen.getByText(RE_REPEATING_EVENTS_AFTER_THE_FIRST)
    ).toBeInTheDocument();
  });
});
