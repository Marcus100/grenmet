import { AuthApiError } from "@barrelsgd/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  createSite: vi.fn(),
  listOrganisationSites: vi.fn(),
  updateSite: vi.fn(),
}));
const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/api", () => api);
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

const { createSiteAction } = await import("./site-actions");

const ORG = "22222222-2222-4222-8222-222222222222";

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

describe("site actions under step-up (ADR-0070)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps a step_up_required 403 on a site with a Turnstile secret to the step-up notice", async () => {
    api.createSite.mockRejectedValue(
      new AuthApiError(
        403,
        "Enter a current authenticator code",
        [],
        "step_up_required"
      )
    );
    const data = new FormData();
    data.set("organisation_id", ORG);
    data.set("key", "gate-form");
    data.set("name", "Gate form");
    data.set("turnstile_mode", "enforce");
    data.set("turnstile_secret", "secret-value");
    const url = await redirected(createSiteAction(data));
    expect(url).toBe(`/organisations/${ORG}?notice=step-up-required`);
    expect(api.createSite).toHaveBeenCalledOnce();
    expect(report.reportError).not.toHaveBeenCalled();
  });
});
