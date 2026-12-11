import { beforeEach, describe, expect, it, vi } from "vitest";

const { redirect, set } = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
  set: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(async () => ({ accessToken: "tok-1" })),
}));

import { finishOnboardingAction } from "./actions";

beforeEach(() => {
  set.mockClear();
  redirect.mockClear();
});

describe("finishOnboardingAction", () => {
  it("remembers the skip on this device and goes home, saving nothing", async () => {
    await expect(finishOnboardingAction()).rejects.toThrow("REDIRECT /");

    expect(set).toHaveBeenCalledWith(
      "account_onboarding_done",
      "1",
      expect.objectContaining({
        httpOnly: true,
        maxAge: 31_536_000,
        path: "/",
        sameSite: "lax",
        secure: false,
      })
    );
  });
});
