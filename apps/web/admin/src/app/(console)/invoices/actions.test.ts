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

const {
  createCustomerAction,
  createDraftAction,
  deleteDraftAction,
  issueAction,
  recordPaymentAction,
  saveDraftAction,
  voidAction,
} = await import("./actions");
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

  it("keeps the key and its body through an invalid retry after an unknown outcome", async () => {
    // The 40000 payment reached FastAPI, the answer was lost, and the form came back
    // with the key and the body it was sent with (#2207).
    api.recordPayment.mockRejectedValueOnce(new TypeError("fetch failed"));
    const partial = { ...GOOD, amount: "400.00" };
    const lost = await submit(partial);
    const carried = lost.url.searchParams.get("payment_body");
    expect(lost.url.searchParams.get("payment_key")).toBe(KEY);
    expect(JSON.parse(carried ?? "null")).toEqual({
      amount_minor: 40_000,
      method: "bank_transfer",
      paid_date: "2026-10-21",
      reference: "TT-1",
    });

    vi.clearAllMocks();
    const invalid = await redirected(
      recordPaymentAction(
        form({
          ...partial,
          amount: "not money",
          carried_body: carried ?? "",
        })
      )
    );
    const url = new URL(invalid, "https://admin.test");
    expect(url.searchParams.get("notice")).toBe("invalid");
    expect(url.searchParams.get("payment_key")).toBe(KEY);
    expect(url.searchParams.get("payment_body")).toBe(carried);
    expect(api.recordPayment).not.toHaveBeenCalled();
  });

  it("retries an unknown outcome with the body it was sent with", async () => {
    api.recordPayment.mockRejectedValueOnce(new TypeError("fetch failed"));
    const lost = await submit(GOOD);
    const carried = lost.url.searchParams.get("payment_body") ?? "";

    api.recordPayment.mockResolvedValue({});
    await submit({ ...GOOD, idempotency_key: KEY, carried_body: carried });
    expect(api.recordPayment).toHaveBeenCalledWith("tok", INVOICE_ID, KEY, {
      amount_minor: 1250,
      method: "bank_transfer",
      paid_date: "2026-10-21",
      reference: "TT-1",
    });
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

const CUSTOMER_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

describe("the other invoice actions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates a draft and opens it", async () => {
    api.createInvoiceDraft.mockResolvedValue({ id: INVOICE_ID });
    const url = await redirected(
      createDraftAction(form({ customer_id: CUSTOMER_ID, notes: "" }))
    );
    expect(url).toBe(`/invoices/${INVOICE_ID}?notice=created`);
    expect(api.createInvoiceDraft).toHaveBeenCalledWith("tok", {
      customer_id: CUSTOMER_ID,
      lines: [],
      notes: null,
    });
  });

  it("refuses a draft without a customer before calling the API", async () => {
    const url = await redirected(createDraftAction(form({ customer_id: "" })));
    expect(url).toBe("/invoices/new?notice=invalid");
    expect(api.createInvoiceDraft).not.toHaveBeenCalled();
  });

  it("maps a refused create to its notice", async () => {
    api.createInvoiceDraft.mockRejectedValue(new AuthApiError(409, "taken"));
    const url = await redirected(
      createDraftAction(form({ customer_id: CUSTOMER_ID }))
    );
    expect(url).toBe("/invoices/new?notice=conflict");
  });

  it("saves a draft, and says so on the invoice", async () => {
    api.replaceInvoiceDraft.mockResolvedValue({});
    const url = await redirected(
      saveDraftAction(
        form({
          invoice_id: INVOICE_ID,
          customer_id: CUSTOMER_ID,
          notes: "Net 30",
        })
      )
    );
    expect(url).toBe(`/invoices/${INVOICE_ID}?notice=saved`);
    expect(api.replaceInvoiceDraft).toHaveBeenCalledWith("tok", INVOICE_ID, {
      customer_id: CUSTOMER_ID,
      lines: [],
      notes: "Net 30",
    });
  });

  it("sends an unknown invoice back to the list", async () => {
    const url = await redirected(saveDraftAction(form({ invoice_id: "x" })));
    expect(url).toBe("/invoices");
  });

  it("deletes a draft and returns to the list; a refusal stays on it", async () => {
    api.deleteInvoiceDraft.mockResolvedValueOnce(undefined);
    expect(
      await redirected(deleteDraftAction(form({ invoice_id: INVOICE_ID })))
    ).toBe("/invoices");
    api.deleteInvoiceDraft.mockRejectedValueOnce(
      new AuthApiError(409, "issued")
    );
    expect(
      await redirected(deleteDraftAction(form({ invoice_id: INVOICE_ID })))
    ).toBe(`/invoices/${INVOICE_ID}?notice=conflict`);
  });

  it("issues with an optional date and refuses a bad one", async () => {
    api.issueInvoice.mockResolvedValue({});
    expect(
      await redirected(
        issueAction(form({ invoice_id: INVOICE_ID, issue_date: "2026-11-29" }))
      )
    ).toBe(`/invoices/${INVOICE_ID}?notice=issued`);
    expect(api.issueInvoice).toHaveBeenCalledWith(
      "tok",
      INVOICE_ID,
      "2026-11-29"
    );
    expect(
      await redirected(
        issueAction(form({ invoice_id: INVOICE_ID, issue_date: "29/11" }))
      )
    ).toBe(`/invoices/${INVOICE_ID}?notice=invalid`);
  });

  it("voids with a reason and maps a failure", async () => {
    api.voidInvoice.mockResolvedValueOnce({});
    expect(
      await redirected(
        voidAction(form({ invoice_id: INVOICE_ID, reason: "Sent twice" }))
      )
    ).toBe(`/invoices/${INVOICE_ID}?notice=voided`);
    expect(
      await redirected(
        voidAction(form({ invoice_id: INVOICE_ID, reason: "x" }))
      )
    ).toBe(`/invoices/${INVOICE_ID}?notice=invalid`);
    api.voidInvoice.mockRejectedValueOnce(new AuthApiError(500, "boom"));
    expect(
      await redirected(
        voidAction(form({ invoice_id: INVOICE_ID, reason: "Sent twice" }))
      )
    ).toBe(`/invoices/${INVOICE_ID}?notice=failed`);
  });

  it("sends an expired session to sign in", async () => {
    api.issueInvoice.mockRejectedValue(new AuthApiError(401, "expired"));
    expect(
      await redirected(issueAction(form({ invoice_id: INVOICE_ID })))
    ).toBe("/signin?sign_in=expired");
  });

  it("creates a billing customer, refusing a bad email first", async () => {
    api.createCustomer.mockResolvedValueOnce({});
    expect(
      await redirected(
        createCustomerAction(
          form({ organisation_id: "org_0123", billing_email: "a@b.co" })
        )
      )
    ).toBe("/customers?notice=customer");
    expect(api.createCustomer).toHaveBeenCalledWith("tok", {
      organisation_id: "org_0123",
      billing_email: "a@b.co",
    });
    expect(
      await redirected(
        createCustomerAction(
          form({ organisation_id: "org_0123", billing_email: "nope" })
        )
      )
    ).toBe("/customers?notice=invalid");
    api.createCustomer.mockRejectedValueOnce(new AuthApiError(409, "exists"));
    expect(
      await redirected(
        createCustomerAction(
          form({ organisation_id: "org_0123", billing_email: "a@b.co" })
        )
      )
    ).toBe("/customers?notice=conflict");
  });
});
