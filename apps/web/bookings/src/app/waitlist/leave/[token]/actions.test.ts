import { ResponseError } from "@barrelsgd/api-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { leaveWaitlist } from "@/lib/booking-api";
import { reportError } from "@/lib/report-error";
import { leaveWaitlistAction } from "./actions";

vi.mock("@/lib/booking-api", () => ({ leaveWaitlist: vi.fn() }));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

// Shaped like a signed leave link, built from parts so no key-like literal sits
// in the source for secret scanning.
const TOKEN = ["v1", "0".repeat(32), "1999999999", "tag"].join(".");

/** A failed call shaped like the API client's, with the token in its request URL. */
function failure(status: number, url: string): ResponseError {
  return new ResponseError({
    data: undefined,
    status,
    statusText: "",
    request: new Request(url),
    response: new Response(null, { status }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("leaveWaitlistAction (#2161)", () => {
  it("leaves the waitlist and shows the outcome without the token in the address", async () => {
    vi.mocked(leaveWaitlist).mockResolvedValue();
    await expect(leaveWaitlistAction(TOKEN)).rejects.toThrow(
      "redirect:/waitlist/leave/done?result=left"
    );
    expect(leaveWaitlist).toHaveBeenCalledWith(TOKEN);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("answers an unknown or expired link the same as any failure, reporting nothing", async () => {
    vi.mocked(leaveWaitlist).mockRejectedValue(
      failure(404, "https://api.example.test/x")
    );
    await expect(leaveWaitlistAction(TOKEN)).rejects.toThrow(
      "redirect:/waitlist/leave/done?result=gone"
    );
    expect(reportError).not.toHaveBeenCalled();
  });

  it("reports a server failure by status only, never the token", async () => {
    vi.mocked(leaveWaitlist).mockRejectedValue(
      failure(503, `https://api.example.test/${TOKEN}`)
    );
    await expect(leaveWaitlistAction(TOKEN)).rejects.toThrow(
      "redirect:/waitlist/leave/done?result=gone"
    );
    expect(reportError).toHaveBeenCalledTimes(1);
    const [reported, area] = vi.mocked(reportError).mock.calls[0] ?? [];
    expect(area).toBe("waitlist-leave");
    expect(String((reported as Error).message)).toContain("503");
    expect(String((reported as Error).message)).not.toContain(TOKEN);
  });

  it("never calls the API with a malformed token", async () => {
    await expect(leaveWaitlistAction("x/../y")).rejects.toThrow(
      "redirect:/waitlist/leave/done?result=gone"
    );
    expect(leaveWaitlist).not.toHaveBeenCalled();
  });
});
