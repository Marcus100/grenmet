import { AuthApiError } from "@barrelsgd/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ decideVerificationCase: vi.fn() }));
const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/moderation-api", () => api);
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

const { approveAction } = await import("./actions");

const ORG = "22222222-2222-4222-8222-222222222222";

describe("approveAction under step-up (ADR-0070)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends a step_up_required 403 to the case page's step-up form", async () => {
    api.decideVerificationCase.mockRejectedValue(
      new AuthApiError(
        403,
        "Enter a current authenticator code",
        [],
        "step_up_required"
      )
    );
    const data = new FormData();
    data.set("organisation_id", ORG);
    data.set("reason", "Papers checked");
    await expect(approveAction({}, data)).rejects.toThrow(
      `REDIRECT:/moderation/${ORG}?notice=step-up-required`
    );
    expect(api.decideVerificationCase).toHaveBeenCalledOnce();
    expect(report.reportError).not.toHaveBeenCalled();
  });
});
