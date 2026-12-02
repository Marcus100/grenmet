import { AuthApiError } from "@barrelsgd/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ createPayout: vi.fn() }));
const draft = vi.hoisted(() => ({
  clearPayoutDraft: vi.fn(),
  savePayoutDraft: vi.fn(),
}));
const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/payments-api", () => api);
vi.mock("@/lib/payout-draft", () => draft);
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

const { recordPayoutAction } = await import("./actions");

const ORG = "22222222-2222-4222-8222-222222222222";
const REQUEST = "33333333-3333-4333-8333-333333333333";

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

describe("recordPayoutAction under step-up (ADR-0070)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns to the same review with the step-up notice, keeps the values out of the address and does not retry", async () => {
    api.createPayout.mockRejectedValue(
      new AuthApiError(
        403,
        "Enter a current authenticator code",
        [],
        "step_up_required"
      )
    );
    const data = new FormData();
    data.set("organisation_id", ORG);
    data.set("amount", "12.50");
    data.set("reference", "BANK-REF-1");
    data.set("note", "Paid early");
    data.set("request_id", REQUEST);

    const url = await redirected(recordPayoutAction(data));

    expect(api.createPayout).toHaveBeenCalledOnce();
    // The prompt sits above the payout heading, so the address points at it.
    expect(url).toBe(
      "/payments?payout=review&notice=step-up-required#payout-step-up"
    );
    for (const value of ["12.50", "1250", "BANK-REF-1", "Paid", ORG]) {
      expect(url).not.toContain(value);
    }
    // The draft is kept (and its short window renewed) on the server side.
    expect(draft.savePayoutDraft).toHaveBeenCalledWith({
      organisationId: ORG,
      amountMinor: 1250,
      reference: "BANK-REF-1",
      note: "Paid early",
    });
    expect(draft.clearPayoutDraft).not.toHaveBeenCalled();
    expect(report.reportError).not.toHaveBeenCalled();
  });
});
