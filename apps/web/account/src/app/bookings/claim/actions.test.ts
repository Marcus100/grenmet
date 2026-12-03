import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  client: vi.fn(),
  report: vi.fn(),
  revalidate: vi.fn(),
  session: vi.fn(),
}));

const { FakeResponseError } = vi.hoisted(() => {
  class HoistedResponseError extends Error {
    data: unknown;
    status: number;
    constructor(status: number, data: unknown) {
      super(`failed with status ${status}`);
      this.status = status;
      this.data = data;
    }
  }
  return { FakeResponseError: HoistedResponseError };
});

vi.mock("@barrelsgd/api-client", () => ({
  bookingsClaimGuestBookings: mocks.claim,
  createClient: mocks.client,
  ResponseError: FakeResponseError,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/auth-config", () => ({
  getAuthConfig: () => ({
    authApiBaseUrl: "http://api",
    authApiPrefix: "/api/v1",
  }),
}));
vi.mock("@/lib/sign-in-path", () => ({
  signInPath: (path: string) => `/signin?returnTo=${encodeURIComponent(path)}`,
}));
vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));

import { CLAIM_IDLE } from "@/lib/claim-bookings";
import { claimBookingsAction } from "./actions";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function form(selected: string[], all: string[] = selected, intent = "") {
  const data = new FormData();
  for (const id of selected) data.append("booking_id", id);
  for (const id of all) data.append("all_booking_id", id);
  if (intent) data.set("intent", intent);
  return data;
}

function apiAnswers(result: Promise<unknown>) {
  mocks.claim.mockReturnValue({ unwrap: () => result });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ accessToken: "account-token" });
  mocks.client.mockImplementation((config: unknown) => ({
    config,
    interceptors: { request: { use: vi.fn() } },
  }));
});

describe("claimBookingsAction", () => {
  it("claims the ticked bookings and returns each outcome", async () => {
    apiAnswers(
      Promise.resolve({
        claimed: 1,
        results: [{ booking_id: A, outcome: "claimed" }],
      })
    );
    const state = await claimBookingsAction(CLAIM_IDLE, form([A], [A, B]));
    expect(mocks.claim.mock.calls[0]?.[0].body).toEqual({ booking_ids: [A] });
    expect(state).toEqual({
      status: "done",
      results: [{ bookingId: A, outcome: "claimed" }],
    });
    expect(mocks.revalidate).toHaveBeenCalledWith("/bookings");
  });

  it("claims every listed booking for the Claim all button", async () => {
    apiAnswers(
      Promise.resolve({
        claimed: 0,
        results: [
          { booking_id: A, outcome: "already_claimed" },
          { booking_id: B, outcome: "not_claimable" },
        ],
      })
    );
    const state = await claimBookingsAction(
      CLAIM_IDLE,
      form([A], [A, B], "all")
    );
    expect(mocks.claim.mock.calls[0]?.[0].body).toEqual({
      booking_ids: [A, B],
    });
    expect(state).toMatchObject({
      status: "done",
      results: [
        { bookingId: A, outcome: "already_claimed" },
        { bookingId: B, outcome: "not_claimable" },
      ],
    });
  });

  it("calls nothing when no valid booking is chosen", async () => {
    const state = await claimBookingsAction(CLAIM_IDLE, form(["nope"], []));
    expect(state).toMatchObject({ status: "error", kind: "failed" });
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it("explains an unverified email without reporting it", async () => {
    apiAnswers(
      Promise.reject(
        new FakeResponseError(403, { code: "email_verification_required" })
      )
    );
    const state = await claimBookingsAction(CLAIM_IDLE, form([A]));
    expect(state).toMatchObject({ status: "error", kind: "unverified" });
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("says a rate limit in plain words without reporting it", async () => {
    apiAnswers(Promise.reject(new FakeResponseError(429, {})));
    const state = await claimBookingsAction(CLAIM_IDLE, form([A]));
    expect(state).toMatchObject({ status: "error", kind: "rate_limited" });
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("asks for a fresh sign-in on 401 and with no session", async () => {
    apiAnswers(Promise.reject(new FakeResponseError(401, {})));
    expect(await claimBookingsAction(CLAIM_IDLE, form([A]))).toMatchObject({
      kind: "sign_in",
    });
    mocks.session.mockResolvedValue(null);
    expect(await claimBookingsAction(CLAIM_IDLE, form([A]))).toMatchObject({
      kind: "sign_in",
    });
  });

  it("reports an unexpected failure once, without the booking ids", async () => {
    apiAnswers(Promise.reject(new FakeResponseError(500, {})));
    const state = await claimBookingsAction(CLAIM_IDLE, form([A]));
    expect(state).toMatchObject({ status: "error", kind: "failed" });
    expect(mocks.report).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mocks.report.mock.calls)).not.toContain(A);
  });

  it("gives the sign-in link back to the claim page", async () => {
    mocks.session.mockResolvedValue(null);
    const state = await claimBookingsAction(CLAIM_IDLE, form([A]));
    expect(state).toMatchObject({
      signInUrl: "/signin?returnTo=%2Fbookings%2Fclaim",
    });
  });

  it("sends at most 100 ids and each only once", async () => {
    const ids = Array.from(
      { length: 120 },
      (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
    );
    apiAnswers(Promise.resolve({ claimed: 0, results: [] }));
    await claimBookingsAction(CLAIM_IDLE, form([...ids, ...ids]));
    const sent = mocks.claim.mock.calls[0]?.[0].body.booking_ids as string[];
    expect(sent).toHaveLength(100);
    expect(new Set(sent).size).toBe(100);
  });

  it("drops a tampered all_booking_id and keeps the valid ones", async () => {
    apiAnswers(Promise.resolve({ claimed: 0, results: [] }));
    await claimBookingsAction(
      CLAIM_IDLE,
      form([], [A, "1 OR 1=1", "../x", B, A], "all")
    );
    expect(mocks.claim.mock.calls[0]?.[0].body).toEqual({
      booking_ids: [A, B],
    });
  });

  it("never puts the token in the returned state", async () => {
    apiAnswers(
      Promise.resolve({
        claimed: 1,
        results: [{ booking_id: A, outcome: "claimed" }],
      })
    );
    const done = await claimBookingsAction(CLAIM_IDLE, form([A]));
    apiAnswers(Promise.reject(new FakeResponseError(500, {})));
    const failed = await claimBookingsAction(CLAIM_IDLE, form([A]));
    expect(JSON.stringify([done, failed])).not.toContain("account-token");
  });
});
