import { AuthApiError } from "@barrelsgd/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  createSuperuserInvitation: vi.fn(),
  revokeSuperuserInvitation: vi.fn(),
}));
const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/superuser-invitations-api", () => api);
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

const { inviteSuperuserAction, revokeSuperuserInvitationAction } = await import(
  "./actions"
);

const STEP_UP = new AuthApiError(
  403,
  "Enter a current authenticator code to continue.",
  [],
  "step_up_required"
);
const IDENTIFIER = "11111111-1111-4111-8111-111111111111";
const PREVIOUS = {
  message: null,
  notice: null,
  resetKey: 0,
  stepUp: false,
  values: { email: "", reason: "" },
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

describe("superuser actions under step-up (ADR-0070)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("invite returns step-up, keeps the values and sends nothing", async () => {
    api.createSuperuserInvitation.mockRejectedValue(STEP_UP);
    const state = await inviteSuperuserAction(
      PREVIOUS,
      form({
        email: "new@barrels.gd",
        reason: "Covers the flags rota for January.",
      })
    );
    expect(state.stepUp).toBe(true);
    expect(state.message).toBeNull();
    expect(state.values.email).toBe("new@barrels.gd");
    expect(api.createSuperuserInvitation).toHaveBeenCalledOnce();
    expect(report.reportError).not.toHaveBeenCalled();
  });

  it("revoke redirects to the step-up notice", async () => {
    api.revokeSuperuserInvitation.mockRejectedValue(STEP_UP);
    const url = await redirected(
      revokeSuperuserInvitationAction(form({ invitation_id: IDENTIFIER }))
    );
    expect(url).toBe("/superusers?notice=step-up-required");
    expect(api.revokeSuperuserInvitation).toHaveBeenCalledOnce();
  });
});
