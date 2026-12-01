import { describe, expect, it } from "vitest";
import { checkReminderLead, REMINDER_LEAD_INVALID } from "./reminder-lead";

describe("checkReminderLead", () => {
  it("takes the four choices", () => {
    for (const hours of [2, 12, 24, 48]) {
      expect(checkReminderLead(String(hours))).toEqual({
        ok: true,
        value: hours,
      });
    }
  });

  it("refuses anything else", () => {
    for (const text of ["", "0", "1", "6", "36", "72", "24.5", "-2", "soon"]) {
      expect(checkReminderLead(text)).toEqual({
        ok: false,
        message: REMINDER_LEAD_INVALID,
      });
    }
  });
});
