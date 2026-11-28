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

vi.mock("@/lib/billing-api", () => api);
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

describe("recordPaymentAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends the form's idempotency key with the payment", async () => {
    api.recordPayment.mockResolvedValue({});
    const url = await redirected(recordPaymentAction(form(GOOD)));
    expect(api.recordPayment).toHaveBeenCalledWith("tok", INVOICE_ID, KEY, {
      amount_minor: 1250,
      method: "bank_transfer",
      paid_date: "2026-10-21",
      reference: "TT-1",
    });
    expect(url).toContain("notice=paid");
  });

  it("refuses a payment without a valid idempotency key", async () => {
    for (const idempotency_key of ["", "not-a-uuid"]) {
      const url = await redirected(
        recordPaymentAction(form({ ...GOOD, idempotency_key }))
      );
      expect(url).toContain("notice=invalid");
    }
    expect(api.recordPayment).not.toHaveBeenCalled();
  });
});
