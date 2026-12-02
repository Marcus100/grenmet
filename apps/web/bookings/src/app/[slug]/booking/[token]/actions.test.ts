import { ResponseError } from "@barrelsgd/api-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelBooking,
  getAvailability,
  getBooking,
  rescheduleBooking,
  stopRebookReminder,
} from "@/lib/booking-api";
import {
  cancelMyBooking,
  loadRescheduleSlots,
  rescheduleMyBooking,
  stopMyRebookReminder,
} from "./actions";

vi.mock("@/lib/booking-api", () => ({
  cancelBooking: vi.fn(),
  getAvailability: vi.fn(),
  getBooking: vi.fn(),
  rescheduleBooking: vi.fn(),
  stopRebookReminder: vi.fn(),
}));

function apiError(status: number, detail: string) {
  return new ResponseError({
    data: { detail },
    status,
    statusText: "",
    request: new Request("http://api.test/x"),
    response: new Response(null, { status }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("loadRescheduleSlots", () => {
  it("uses the booking's own service and provider, not the browser's", async () => {
    vi.mocked(getBooking).mockResolvedValue({
      service_id: "svc",
      provider_id: "prov",
    } as never);
    vi.mocked(getAvailability).mockResolvedValue({
      timezone: "America/Grenada",
      slots: [],
    } as never);
    const outcome = await loadRescheduleSlots(
      "sea-salt-spa",
      "tok",
      "2027-01-05"
    );
    expect(getAvailability).toHaveBeenCalledWith(
      "sea-salt-spa",
      "svc",
      "2027-01-05",
      "prov"
    );
    expect(outcome).toEqual({
      ok: true,
      data: { timezone: "America/Grenada", slots: [] },
    });
  });

  it("says the link expired for an unknown token", async () => {
    vi.mocked(getBooking).mockResolvedValue(null);
    expect(
      await loadRescheduleSlots("sea-salt-spa", "tok", "2027-01-05")
    ).toMatchObject({ ok: false, code: "not_found" });
  });

  it("rejects a bad day or slug", async () => {
    expect(
      await loadRescheduleSlots("sea-salt-spa", "tok", "tomorrow")
    ).toMatchObject({ ok: false, code: "invalid" });
    expect(
      await loadRescheduleSlots("Bad Slug", "tok", "2027-01-05")
    ).toMatchObject({ ok: false, code: "invalid" });
    expect(getBooking).not.toHaveBeenCalled();
  });
});

describe("cancelMyBooking", () => {
  it("returns the cancelled booking", async () => {
    vi.mocked(cancelBooking).mockResolvedValue({
      status: "cancelled",
    } as never);
    expect(await cancelMyBooking("sea-salt-spa", "tok", null)).toEqual({
      ok: true,
      data: { status: "cancelled" },
    });
    expect(cancelBooking).toHaveBeenCalledWith("tok", null, "sea-salt-spa");
  });

  it("passes the customer's reason on to the API", async () => {
    vi.mocked(cancelBooking).mockResolvedValue({
      status: "cancelled",
    } as never);
    await cancelMyBooking("sea-salt-spa", "tok", "Flight changed");
    expect(cancelBooking).toHaveBeenCalledWith(
      "tok",
      "Flight changed",
      "sea-salt-spa"
    );
  });

  it("refuses a reason longer than the API keeps, without calling it", async () => {
    vi.mocked(cancelBooking).mockClear();
    expect(
      await cancelMyBooking("sea-salt-spa", "tok", "x".repeat(301))
    ).toMatchObject({
      ok: false,
    });
    expect(cancelBooking).not.toHaveBeenCalled();
  });

  it("maps an API refusal to a failure", async () => {
    vi.mocked(cancelBooking).mockRejectedValue(
      apiError(409, "Too late to cancel online")
    );
    expect(await cancelMyBooking("sea-salt-spa", "tok", null)).toMatchObject({
      ok: false,
    });
  });

  it("refuses a malformed slug without calling the API", async () => {
    vi.mocked(cancelBooking).mockClear();
    expect(await cancelMyBooking("Not A Slug", "tok", null)).toMatchObject({
      ok: false,
    });
    expect(cancelBooking).not.toHaveBeenCalled();
  });
});

describe("rescheduleMyBooking", () => {
  it("rejects a non-UTC instant", async () => {
    expect(
      await rescheduleMyBooking("sea-salt-spa", "tok", "next tuesday")
    ).toMatchObject({
      ok: false,
      code: "invalid",
    });
    expect(rescheduleBooking).not.toHaveBeenCalled();
  });

  it("reschedules to the chosen instant", async () => {
    vi.mocked(rescheduleBooking).mockResolvedValue({
      status: "pending",
    } as never);
    const outcome = await rescheduleMyBooking(
      "sea-salt-spa",
      "tok",
      "2027-01-06T13:30:00Z"
    );
    expect(rescheduleBooking).toHaveBeenCalledWith(
      "tok",
      "2027-01-06T13:30:00Z",
      "sea-salt-spa"
    );
    expect(outcome.ok).toBe(true);
  });
});

describe("stopMyRebookReminder", () => {
  it("stops the reminder, then returns the booking as it now is", async () => {
    vi.mocked(stopRebookReminder).mockResolvedValue();
    vi.mocked(getBooking).mockResolvedValue({
      rebook_reminder_days: null,
    } as never);
    expect(
      await stopMyRebookReminder("sea-salt-spa", "tok-1234567890abcdef")
    ).toEqual({
      ok: true,
      data: { rebook_reminder_days: null },
    });
    expect(stopRebookReminder).toHaveBeenCalledWith("tok-1234567890abcdef");
    expect(getBooking).toHaveBeenCalledWith(
      "tok-1234567890abcdef",
      "sea-salt-spa"
    );
  });

  it("reports an expired link like any other manage action", async () => {
    vi.mocked(stopRebookReminder).mockRejectedValue(apiError(404, "Not found"));
    const outcome = await stopMyRebookReminder(
      "sea-salt-spa",
      "tok-1234567890abcdef"
    );
    expect(outcome.ok).toBe(false);
  });
});
