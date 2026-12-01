import { AuthApiError } from "@barrelsgd/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentFormState } from "@/lib/invoice-form";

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

const INVOICE_ID = "0b6f9c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const KEY = "5b1d0f6c-0c0a-4c53-9a51-6a2ee2b3c001";
const FIRST_P = "9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d";
const SECOND_P = "1f2e3d4c-5b6a-4987-8a7b-6c5d4e3f2a1b";
/** Anything about a payment that must never reach a redirect URL. */
const LEAKED = /TT-1|1250|12\.50|payment_body|payment_key|reference|amount/u;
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

  const START: PaymentFormState = {
    attempt: 0,
    key: KEY,
    values: {
      amount: "",
      method: "bank_transfer",
      paid_date: "",
      reference: "",
    },
  };
  const SENT = {
    amount: "12.50",
    method: "bank_transfer",
    paid_date: "2026-10-21",
    reference: "TT-1",
  };

  /** Submits the form to the action; returns the state it hands back. */
  function send(
    previous: PaymentFormState,
    values: Record<string, string>
  ): Promise<PaymentFormState> {
    return recordPaymentAction(previous, form(values));
  }

  it("sends the form's key and redirects after a confirmed success", async () => {
    api.recordPayment.mockResolvedValue({});
    const target = await redirected(recordPaymentAction(START, form(GOOD)));
    expect(api.recordPayment).toHaveBeenCalledWith("tok", INVOICE_ID, KEY, {
      amount_minor: 1250,
      method: "bank_transfer",
      paid_date: "2026-10-21",
      reference: "TT-1",
    });
    const url = new URL(target, "https://admin.test");
    expect(url.searchParams.get("notice")).toBe("paid");
    expect(url.searchParams.has("payment_key")).toBe(false);
  });

  it("keeps the key and the values after an unknown outcome, without a redirect", async () => {
    // The connection drops after FastAPI may have recorded the payment.
    api.recordPayment.mockRejectedValueOnce(new TypeError("fetch failed"));
    const next = await send(START, GOOD);
    expect(next.notice).toBe("unknown");
    expect(next.key).toBe(KEY);
    expect(next.values).toEqual(SENT);
    expect(report.reportError).toHaveBeenCalledOnce();
  });

  it("retries with the same key and the same body", async () => {
    api.recordPayment.mockRejectedValueOnce(new TypeError("fetch failed"));
    const lost = await send(START, GOOD);
    api.recordPayment.mockResolvedValue({});
    await redirected(recordPaymentAction(lost, form(GOOD)));
    expect(api.recordPayment).toHaveBeenLastCalledWith("tok", INVOICE_ID, KEY, {
      amount_minor: 1250,
      method: "bank_transfer",
      paid_date: "2026-10-21",
      reference: "TT-1",
    });
  });

  it("keeps the key and the values through an invalid retry", async () => {
    api.recordPayment.mockRejectedValueOnce(new TypeError("fetch failed"));
    const lost = await send(START, { ...GOOD, amount: "400.00" });
    vi.clearAllMocks();
    const invalid = await send(lost, { ...GOOD, amount: "not money" });
    expect(invalid.notice).toBe("invalid");
    expect(invalid.key).toBe(KEY);
    expect(invalid.values.amount).toBe("not money");
    expect(api.recordPayment).not.toHaveBeenCalled();
  });

  it("treats a server error as unknown: FastAPI may have recorded it", async () => {
    // A 503 from a proxy or a crash after commit: the key is kept and the notice says to check., async () => {
    api.recordPayment.mockRejectedValueOnce(new AuthApiError(503, "down"));
    const next = await send(START, GOOD);
    expect(next.notice).toBe("unknown");
    expect(next.key).toBe(KEY);
  });

  it("treats throttling and timeouts as unknown too: a proxy may answer after a commit", async () => {
    for (const status of [408, 425, 429]) {
      api.recordPayment.mockRejectedValueOnce(
        new AuthApiError(status, "later")
      );
      const next = await send(START, GOOD);
      expect(next.notice).toBe("unknown");
      expect(next.key).toBe(KEY);
    }
  });

  it("treats a 4xx refusal as nothing recorded and keeps the key", async () => {
    api.recordPayment.mockRejectedValueOnce(new AuthApiError(422, "bad body"));
    const next = await send(START, GOOD);
    expect(next.notice).toBe("invalid");
    expect(next.key).toBe(KEY);
  });

  it("gives each confirmed success a new p, never the payment's own key", async () => {
    api.recordPayment.mockResolvedValue({});
    const spy = vi
      .spyOn(crypto, "randomUUID")
      .mockReturnValueOnce(
        FIRST_P as `${string}-${string}-${string}-${string}-${string}`
      )
      .mockReturnValueOnce(
        SECOND_P as `${string}-${string}-${string}-${string}-${string}`
      );
    const one = new URL(
      await redirected(recordPaymentAction(START, form(GOOD))),
      "https://admin.test"
    );
    const two = new URL(
      await redirected(recordPaymentAction(START, form(GOOD))),
      "https://admin.test"
    );
    spy.mockRestore();
    expect(one.searchParams.get("p")).toBe(FIRST_P);
    expect(two.searchParams.get("p")).toBe(SECOND_P);
    expect(one.searchParams.get("p")).not.toBe(KEY);
  });

  it("puts no payment detail in any redirect URL", async () => {
    api.recordPayment.mockResolvedValue({});
    vi.spyOn(crypto, "randomUUID").mockReturnValue(
      FIRST_P as `${string}-${string}-${string}-${string}-${string}`
    );
    const paid = await redirected(recordPaymentAction(START, form(GOOD)));
    const badKey = await redirected(
      recordPaymentAction(START, form({ ...GOOD, idempotency_key: "" }))
    );
    for (const target of [paid, badKey]) {
      expect(target).not.toMatch(LEAKED);
    }
  });

  it("refuses a payment without a valid key", async () => {
    for (const idempotency_key of ["", "not-a-uuid"]) {
      const url = await redirected(
        recordPaymentAction(START, form({ ...GOOD, idempotency_key }))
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
