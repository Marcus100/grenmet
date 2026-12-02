import { AuthApiError } from "@barrelsgd/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ createPayout: vi.fn() }));
const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/payments-api", () => api);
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

  it("returns to the same proposal with the step-up notice and does not retry the payout", async () => {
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
    data.set("note", "");
    data.set("request_id", REQUEST);

    const url = await redirected(recordPayoutAction(data));

    expect(api.createPayout).toHaveBeenCalledOnce();
    expect(url).toContain("/payments?");
    expect(url).toContain("notice=step-up-required");
    expect(url).toContain("payout_amount=12.50");
    expect(url).toContain(`payout_organisation_id=${ORG}`);
    expect(url).toContain("payout_reference=BANK-REF-1");
    expect(url.endsWith("#payout-heading")).toBe(true);
    expect(report.reportError).not.toHaveBeenCalled();
  });
});
