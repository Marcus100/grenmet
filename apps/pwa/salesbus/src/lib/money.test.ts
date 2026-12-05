import { describe, expect, it } from "vitest";
import { formatMoney, grenadaToday, moneyText, parseMoney } from "@/lib/money";

describe("money", () => {
  it("reads typed amounts as whole minor units", () => {
    expect(parseMoney("12")).toBe(1200);
    expect(parseMoney("12.5")).toBe(1250);
    expect(parseMoney(" 12.05 ")).toBe(1205);
    expect(parseMoney("0.99")).toBe(99);
    // 0.1 + 0.2 style float traps never occur: no float arithmetic is used.
    expect(parseMoney("19.99")).toBe(1999);
  });

  it("refuses anything that is not a plain amount", () => {
    for (const text of ["", "abc", "-5", "1.234", "1,50", "1e3", ".5", "12."]) {
      expect(parseMoney(text), text).toBeNull();
    }
  });

  it("shows minor units as major units", () => {
    expect(formatMoney(1250)).toBe("XCD 12.50");
    expect(formatMoney(0)).toBe("XCD 0.00");
    expect(moneyText(1250)).toBe("12.50");
    expect(moneyText(null)).toBe("");
  });

  it("uses the Grenada date, not the UTC date, late in the evening", () => {
    // 01:30 UTC on the 6th is 21:30 on the 5th in Grenada (UTC-4).
    expect(grenadaToday(new Date("2026-12-06T01:30:00Z"))).toBe("2026-12-05");
    expect(grenadaToday(new Date("2026-12-05T12:00:00Z"))).toBe("2026-12-05");
  });
});
