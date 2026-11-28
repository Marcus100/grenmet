import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiError, BOOKING_ID, ORG_ID, session } from "@/test/studio";

const reportError = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("@/lib/report-error", () => ({ reportError }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));
vi.mock("@/lib/session", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/studio-api", () => ({
  findOrganisation: vi.fn(),
  setCustomerNotes: vi.fn(),
}));

import { getSession } from "@/lib/session";
import { findOrganisation, setCustomerNotes } from "@/lib/studio-api";
import { saveCustomerNotesAction } from "./actions";

const SLUG = "sea-salt";
const CUSTOMER = "c0ffee00-0000-4000-8000-000000000001";
const IDLE = { status: "idle" } as const;

function form(staffNotes: string) {
  const data = new FormData();
  data.set("staffNotes", staffNotes);
  return data;
}

function save(staffNotes: string, customerId = CUSTOMER) {
  return saveCustomerNotesAction(
    SLUG,
    BOOKING_ID,
    customerId,
    IDLE,
    form(staffNotes)
  );
}

beforeEach(() => {
  reportError.mockReset();
  revalidatePath.mockReset();
  vi.mocked(setCustomerNotes).mockReset();
  vi.mocked(getSession).mockResolvedValue(session);
  vi.mocked(findOrganisation).mockResolvedValue({
    id: ORG_ID,
    name: "Sea Salt Spa",
    slug: SLUG,
    role: "member",
  });
});

describe("saveCustomerNotesAction", () => {
  it("lets any member save, then refreshes the booking page", async () => {
    vi.mocked(setCustomerNotes).mockResolvedValue({} as never);

    await expect(save("Formula 6N")).resolves.toEqual({
      status: "success",
      message: "Notes saved.",
    });

    expect(setCustomerNotes).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      CUSTOMER,
      "Formula 6N"
    );
    expect(revalidatePath).toHaveBeenCalledWith(
      `/studio/${SLUG}/bookings/${BOOKING_ID}`
    );
  });

  it("refuses notes over the limit before calling the API", async () => {
    const result = await save("x".repeat(2001));

    expect(result).toMatchObject({ status: "error", kind: "invalid" });
    expect(setCustomerNotes).not.toHaveBeenCalled();
  });

  it("counts a line break once, as the API does, not as CRLF", async () => {
    vi.mocked(setCustomerNotes).mockResolvedValue({} as never);
    const lines = Array.from({ length: 100 }, () => "x".repeat(19)).join(
      "\r\n"
    );

    await expect(save(lines)).resolves.toMatchObject({ status: "success" });
    expect(vi.mocked(setCustomerNotes).mock.calls[0]?.[3]).not.toContain("\r");
  });

  it("says an erased customer takes no notes (409)", async () => {
    vi.mocked(setCustomerNotes).mockRejectedValue(apiError(409));

    await expect(save("Latex")).resolves.toMatchObject({
      status: "error",
      message: "This customer's details were erased.",
    });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("refuses an id that is not a customer id", async () => {
    const result = await save("Formula", "../x");

    expect(result).toMatchObject({ status: "error", kind: "not_found" });
    expect(setCustomerNotes).not.toHaveBeenCalled();
  });

  it("says the customer is gone on a 404, without reporting it", async () => {
    vi.mocked(setCustomerNotes).mockRejectedValue(apiError(404));

    const result = await save("Formula");

    expect(result).toMatchObject({
      status: "error",
      message: "This customer is no longer on your list.",
    });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("reports a server fault and says the typed text is kept", async () => {
    vi.mocked(setCustomerNotes).mockRejectedValue(apiError(503));

    const result = await save("Latex allergy");

    expect(result).toMatchObject({ status: "error", kind: "unavailable" });
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      "studio-customer-notes"
    );
    expect(JSON.stringify(reportError.mock.calls)).not.toContain(
      "Latex allergy"
    );
  });

  it("sends a signed-out person to sign in and back to the booking", async () => {
    vi.mocked(getSession).mockResolvedValue(null);

    await expect(save("Formula")).rejects.toHaveProperty(
      "message",
      expect.stringContaining("NEXT_REDIRECT /signin?")
    );
  });
});
