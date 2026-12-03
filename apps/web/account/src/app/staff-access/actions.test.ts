import { beforeEach, describe, expect, it, vi } from "vitest";

const requestStaffAccess = vi.hoisted(() => vi.fn());
const reportError = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  })
);
const getSession = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/account-user-api", () => ({ requestStaffAccess }));
vi.mock("@/lib/report-error", () => ({ reportError }));
vi.mock("@/lib/session", () => ({ getSession }));

import { requestStaffAccessAction } from "./actions";

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ accessToken: "own-token" });
});

describe("requestStaffAccessAction", () => {
  it("asks the API with the signed-in person's own token", async () => {
    requestStaffAccess.mockResolvedValue({});
    await requestStaffAccessAction();
    expect(requestStaffAccess).toHaveBeenCalledWith("own-token");
    expect(reportError).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor to sign in without calling the API", async () => {
    getSession.mockResolvedValue(null);
    await expect(requestStaffAccessAction()).rejects.toThrow(
      "REDIRECT:/signin?returnTo=%2Fprofile"
    );
    expect(requestStaffAccess).not.toHaveBeenCalled();
  });

  it("reports a failed request and does not throw to the page", async () => {
    const error = new Error("down");
    requestStaffAccess.mockRejectedValue(error);
    await requestStaffAccessAction();
    expect(reportError).toHaveBeenCalledWith(error, "account-staff-access");
  });
});
