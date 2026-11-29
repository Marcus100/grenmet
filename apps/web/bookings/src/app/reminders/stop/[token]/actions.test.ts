import { beforeEach, describe, expect, it, vi } from "vitest";
import { stopRebookReminder } from "@/lib/booking-api";
import { stopReminderAction } from "./actions";

vi.mock("@/lib/booking-api", () => ({ stopRebookReminder: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

// Shaped like a signed stop link, built from parts so no key-like literal sits
// in the source for secret scanning.
const TOKEN = ["v1", "0".repeat(32), "1999999999", "tag"].join(".");

beforeEach(() => {
  vi.resetAllMocks();
});

describe("stopReminderAction (#2075)", () => {
  it("stops the reminders and says so on the same page", async () => {
    vi.mocked(stopRebookReminder).mockResolvedValue();
    await expect(stopReminderAction(TOKEN)).rejects.toThrow(
      `redirect:/reminders/stop/${TOKEN}?result=stopped`
    );
    expect(stopRebookReminder).toHaveBeenCalledWith(TOKEN);
  });

  it("says the link is not valid when the API refuses it", async () => {
    vi.mocked(stopRebookReminder).mockRejectedValue(new Error("404"));
    await expect(stopReminderAction(TOKEN)).rejects.toThrow(
      `redirect:/reminders/stop/${TOKEN}?result=gone`
    );
  });

  it("never calls the API with a malformed token", async () => {
    await expect(stopReminderAction("x/../y")).rejects.toThrow("result=gone");
    expect(stopRebookReminder).not.toHaveBeenCalled();
  });
});
