import { AuthApiError } from "@barrelsgd/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  createCustomer: vi.fn(),
  createInvoiceDraft: vi.fn(),
  deleteInvoiceDraft: vi.fn(),
  issueInvoice: vi.fn(),
  recordPayment: vi.fn(),
  replaceInvoiceDraft: vi.fn(),
  voidInvoice: vi.fn(),
}));

const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/billing-api", () => api);
vi.mock("@/lib/report-error", () => report);
vi.mock("@/lib/staff-gate", () => ({
  requireGate: () =>
    Promise.resolve({ status: "staff", accessToken: "tok", email: "s@x.gd" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { recordPaymentAction } = await import("./actions");
const { paymentKeyForView } = await import("@/lib/invoice-form");

const INVOICE_ID = "0b6f9c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const KEY = "5b1d0f6c-0c0a-4c53-9a51-6a2ee2b3c001";
const GOOD = {
  invoice_id: INVOICE_ID,
  method: "bank_transfer",
  amount: "12.50",
  paid_date: "2026-10-21",
  reference: "TT-1",
  idempotency_key: KEY,
};

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

async function redirected(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("REDIRECT:")) {
      return error.message.slice("REDIRECT:".length);
    }
    throw error;
  }
  throw new Error("expected a redirect");
}

/** Submits the form; returns the key the API got and the redirect target. */
async function submit(
  values: Record<string, string>
): Promise<{ key: string; url: URL }> {
  const target = await redirected(recordPaymentAction(form(values)));
  const call = api.recordPayment.mock.calls.at(-1);
  expect(call?.slice(0, 2)).toEqual(["tok", INVOICE_ID]);
  return { key: String(call?.[2]), url: new URL(target, "https://admin.test") };
}

describe("recordPaymentAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends the form's key and drops it after a confirmed success", async () => {
    api.recordPayment.mockResolvedValue({});
    const { key, url } = await submit(GOOD);
    expect(api.recordPayment).toHaveBeenCalledWith("tok", INVOICE_ID, KEY, {
      amount_minor: 1250,
      method: "bank_transfer",
      paid_date: "2026-10-21",
      reference: "TT-1",
    });
    expect(key).toBe(KEY);
    expect(url.searchParams.get("notice")).toBe("paid");
    expect(url.searchParams.has("payment_key")).toBe(false);
  });

  it("reuses the key when the outcome of a submit is unknown", async () => {
    // The connection drops after FastAPI may have recorded the payment.
    api.recordPayment.mockRejectedValueOnce(new TypeError("fetch failed"));
    const lost = await submit(GOOD);
    expect(lost.url.searchParams.get("notice")).toBe("failed");
    expect(report.reportError).toHaveBeenCalledOnce();
    // The page re-renders the form with the carried key, so the retry replays.
    const rendered = paymentKeyForView(
      lost.url.searchParams.get("payment_key") ?? undefined
    );
    expect(rendered).toBe(KEY);
    api.recordPayment.mockResolvedValue({});
    const retried = await submit({ ...GOOD, idempotency_key: rendered });
    expect(retried.key).toBe(lost.key);
  });

  it("reuses the key after a refused submit", async () => {
    api.recordPayment.mockRejectedValueOnce(new AuthApiError(503, "down"));
    const { url } = await submit(GOOD);
    expect(url.searchParams.get("notice")).toBe("failed");
    expect(url.searchParams.get("payment_key")).toBe(KEY);
  });

  it("gives the next payment after a success a new key", async () => {
    api.recordPayment.mockResolvedValue({});
    const first = await submit(GOOD);
    const rendered = paymentKeyForView(
      first.url.searchParams.get("payment_key") ?? undefined
    );
    expect(rendered).not.toBe(KEY);
    const second = await submit({ ...GOOD, idempotency_key: rendered });
    expect(second.key).not.toBe(first.key);
  });

  it("refuses a payment without a valid key", async () => {
    for (const idempotency_key of ["", "not-a-uuid"]) {
      const url = await redirected(
        recordPaymentAction(form({ ...GOOD, idempotency_key }))
      );
      expect(url).toContain("notice=invalid");
    }
    expect(api.recordPayment).not.toHaveBeenCalled();
  });
});
