import type { MembershipRole } from "@barrelsgd/api-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiError, ORG_ID, session } from "@/test/studio";

const reportError = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("@/lib/report-error", () => ({ reportError }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/studio-api", () => ({
  createExternalCalendar: vi.fn(),
  deleteExternalCalendar: vi.fn(),
  findOrganisation: vi.fn(),
  refreshExternalCalendar: vi.fn(),
  updateExternalCalendar: vi.fn(),
}));

import { redirect } from "next/navigation";
import { EXTERNAL_CALENDAR_IDLE } from "@/lib/external-calendar";
import { getSession } from "@/lib/session";
import {
  createExternalCalendar,
  deleteExternalCalendar,
  findOrganisation,
  refreshExternalCalendar,
  updateExternalCalendar,
} from "@/lib/studio-api";
import {
  connectExternalCalendarAction,
  refreshExternalCalendarAction,
  removeExternalCalendarAction,
  setExternalCalendarEnabledAction,
} from "./external-calendar-actions";

const RE_SECRET_TOKEN = /secret-token/u;

const SLUG = "sea-salt";
const PROVIDER_ID = "33333333-3333-4333-8333-333333333333";
const FEED_ID = "66666666-6666-4666-8666-666666666666";
const SECRET_URL = "https://calendar.example.com/feed/secret-token-01.ics";

function org(role: MembershipRole) {
  vi.mocked(findOrganisation).mockResolvedValue({
    id: ORG_ID,
    name: "Sea Salt Spa",
    slug: SLUG,
    role,
  });
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(redirect).mockReset();
  vi.mocked(getSession).mockResolvedValue(session as never);
  org("owner");
});

describe("connectExternalCalendarAction", () => {
  it("sends the trimmed address once, for the provider, to the organisation", async () => {
    vi.mocked(createExternalCalendar).mockResolvedValue({} as never);

    const state = await connectExternalCalendarAction(
      SLUG,
      PROVIDER_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({ url: `  ${SECRET_URL}  ` })
    );

    expect(createExternalCalendar).toHaveBeenCalledTimes(1);
    expect(createExternalCalendar).toHaveBeenCalledWith(
      session.accessToken,
      ORG_ID,
      { provider_id: PROVIDER_ID, url: SECRET_URL }
    );
    expect(state.status).toBe("success");
    expect(revalidatePath).toHaveBeenCalledWith(`/studio/${SLUG}/settings`);
    expect(revalidatePath).toHaveBeenCalledWith(`/studio/${SLUG}/people`);
  });

  it("asks for the link and makes no call when the field is empty", async () => {
    const state = await connectExternalCalendarAction(
      SLUG,
      PROVIDER_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({ url: "   " })
    );
    expect(createExternalCalendar).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", kind: "invalid" });
  });

  it("refuses a link longer than the API accepts without calling it", async () => {
    const state = await connectExternalCalendarAction(
      SLUG,
      PROVIDER_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({ url: `https://x.example.com/${"a".repeat(2100)}` })
    );
    expect(createExternalCalendar).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", kind: "invalid" });
  });

  it("refuses a provider id that is not a uuid without calling the API", async () => {
    const state = await connectExternalCalendarAction(
      SLUG,
      "not-a-uuid",
      EXTERNAL_CALENDAR_IDLE,
      form({ url: SECRET_URL })
    );
    expect(createExternalCalendar).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error" });
  });

  it("shows the limit message when the organisation is full", async () => {
    vi.mocked(createExternalCalendar).mockRejectedValue(
      apiError(409, {
        detail: "An organisation can connect at most 50 external calendars",
        code: "EXTERNAL_CALENDAR_LIMIT",
      })
    );
    const state = await connectExternalCalendarAction(
      SLUG,
      PROVIDER_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({ url: SECRET_URL })
    );
    expect(state).toMatchObject({
      status: "error",
      kind: "conflict",
      message:
        "This organisation has reached the most external calendars it can connect.",
    });
  });

  it("never reports the address when the API faults", async () => {
    vi.mocked(createExternalCalendar).mockRejectedValue(
      apiError(500, { detail: SECRET_URL })
    );
    const state = await connectExternalCalendarAction(
      SLUG,
      PROVIDER_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({ url: SECRET_URL })
    );
    expect(reportError).toHaveBeenCalledTimes(1);
    // JSON.stringify omits an Error's message, so read the reported error's fields.
    const reported: unknown = reportError.mock.calls[0]?.[0];
    expect(reported).toBeInstanceOf(Error);
    const captured = reported as Error;
    expect(captured.message).toContain("500");
    expect(captured.message).not.toMatch(RE_SECRET_TOKEN);
    expect(captured.stack ?? "").not.toMatch(RE_SECRET_TOKEN);
    expect(captured.name).not.toMatch(RE_SECRET_TOKEN);
    expect(state).toMatchObject({ status: "error" });
    expect(JSON.stringify(state)).not.toMatch(RE_SECRET_TOKEN);
  });

  it("refuses a member before any call and says who can connect", async () => {
    org("member");
    const state = await connectExternalCalendarAction(
      SLUG,
      PROVIDER_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({ url: SECRET_URL })
    );
    expect(createExternalCalendar).not.toHaveBeenCalled();
    expect(state).toMatchObject({
      status: "error",
      kind: "forbidden",
      message: "You need admin access to change calendars.",
    });
  });

  it("sends a signed-out person to sign-in", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    // next/navigation's redirect throws; the mock must too, or the action would run on.
    vi.mocked(redirect).mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });
    await expect(
      connectExternalCalendarAction(
        SLUG,
        PROVIDER_ID,
        EXTERNAL_CALENDAR_IDLE,
        form({ url: SECRET_URL })
      )
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith(
      `/signin?${new URLSearchParams({ returnTo: `/studio/${SLUG}/settings` })}`
    );
    expect(createExternalCalendar).not.toHaveBeenCalled();
  });
});

describe("setExternalCalendarEnabledAction", () => {
  it("switches the feed off with its own id", async () => {
    vi.mocked(updateExternalCalendar).mockResolvedValue({} as never);
    const state = await setExternalCalendarEnabledAction(
      SLUG,
      FEED_ID,
      false,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(updateExternalCalendar).toHaveBeenCalledWith(
      session.accessToken,
      ORG_ID,
      FEED_ID,
      { enabled: false }
    );
    expect(state).toMatchObject({
      status: "success",
      message: "Calendar turned off.",
    });
  });

  it("switches the feed on", async () => {
    vi.mocked(updateExternalCalendar).mockResolvedValue({} as never);
    await setExternalCalendarEnabledAction(
      SLUG,
      FEED_ID,
      true,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(updateExternalCalendar).toHaveBeenCalledWith(
      session.accessToken,
      ORG_ID,
      FEED_ID,
      { enabled: true }
    );
  });

  it("refuses a feed id that is not a uuid", async () => {
    const state = await setExternalCalendarEnabledAction(
      SLUG,
      "nope",
      true,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(updateExternalCalendar).not.toHaveBeenCalled();
    expect(state.status).toBe("error");
  });

  it("refuses a member without calling the API", async () => {
    org("member");
    const state = await setExternalCalendarEnabledAction(
      SLUG,
      FEED_ID,
      false,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(updateExternalCalendar).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", kind: "forbidden" });
  });
});

describe("refreshExternalCalendarAction", () => {
  it("reports a failed read that the API answers with 200", async () => {
    vi.mocked(refreshExternalCalendar).mockResolvedValue({
      last_error: "fetch_failed",
    } as never);
    const state = await refreshExternalCalendarAction(
      SLUG,
      FEED_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(state).toMatchObject({
      status: "error",
      kind: "unavailable",
      message:
        "We could not reach this calendar. Check that the link opens in a browser, then use Refresh now.",
    });
  });

  it("reads the calendar now with its id", async () => {
    vi.mocked(refreshExternalCalendar).mockResolvedValue({} as never);
    const state = await refreshExternalCalendarAction(
      SLUG,
      FEED_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(refreshExternalCalendar).toHaveBeenCalledWith(
      session.accessToken,
      ORG_ID,
      FEED_ID
    );
    expect(state.status).toBe("success");
  });

  it("shows the cooldown message on 409 and reports nothing", async () => {
    vi.mocked(refreshExternalCalendar).mockRejectedValue(
      apiError(409, { detail: "This calendar was refreshed a moment ago" })
    );
    const state = await refreshExternalCalendarAction(
      SLUG,
      FEED_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(state).toMatchObject({
      status: "error",
      kind: "conflict",
      message:
        "This calendar was read a moment ago. You can refresh it again in about a minute.",
    });
    expect(reportError).not.toHaveBeenCalled();
  });
});

describe("removeExternalCalendarAction", () => {
  it("removes the feed with its id", async () => {
    vi.mocked(deleteExternalCalendar).mockResolvedValue(undefined);
    const state = await removeExternalCalendarAction(
      SLUG,
      FEED_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(deleteExternalCalendar).toHaveBeenCalledWith(
      session.accessToken,
      ORG_ID,
      FEED_ID
    );
    expect(state.status).toBe("success");
  });

  it("says a calendar that is already gone is no longer connected", async () => {
    vi.mocked(deleteExternalCalendar).mockRejectedValue(apiError(404));
    const state = await removeExternalCalendarAction(
      SLUG,
      FEED_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(state).toMatchObject({
      status: "error",
      kind: "not_found",
      message: "That calendar is no longer connected.",
    });
  });

  it("refuses a member without calling the API", async () => {
    org("member");
    await removeExternalCalendarAction(
      SLUG,
      FEED_ID,
      EXTERNAL_CALENDAR_IDLE,
      form({})
    );
    expect(deleteExternalCalendar).not.toHaveBeenCalled();
  });
});
