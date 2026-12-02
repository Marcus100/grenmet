import { AuthApiError } from "@barrelsgd/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ revokeApiKey: vi.fn() }));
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

const { revokeApiKeyAction } = await import("./api-key-actions");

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

describe("revokeApiKeyAction under step-up (ADR-0070)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps a step_up_required 403 to the step-up notice on the same page", async () => {
    api.revokeApiKey.mockRejectedValue(
      new AuthApiError(
        403,
        "Enter a current authenticator code",
        [],
        "step_up_required"
      )
    );
    const data = new FormData();
    data.set("organisation_id", ORG);
    data.set("key_id", "key-1");
    const url = await redirected(revokeApiKeyAction(data));
    expect(url).toBe(`/organisations/${ORG}?notice=step-up-required`);
    expect(api.revokeApiKey).toHaveBeenCalledOnce();
    expect(report.reportError).not.toHaveBeenCalled();
  });
});
