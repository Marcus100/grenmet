import { describe, expect, it } from "vitest";
import {
  formatMoney,
  formatPrice,
  MAX_AMOUNT_MINOR,
  parseAmountMinor,
  quickTenders,
} from "@/lib/money";

describe("formatMoney", () => {
  it("shows major and minor units", () => {
    expect(formatMoney(1250)).toBe("XCD 12.50");
    expect(formatMoney(5)).toBe("XCD 0.05");
    expect(formatMoney(0)).toBe("XCD 0.00");
  });

  it("marks a void's negative amount", () => {
    expect(formatMoney(-1250)).toBe("-XCD 12.50");
  });

  it("says when there is no price", () => {
    expect(formatPrice(null, null)).toBe("No price yet");
    expect(formatPrice(300, "XCD")).toBe("XCD 3.00");
  });
});

describe("parseAmountMinor", () => {
  it("reads plain amounts", () => {
    expect(parseAmountMinor("12")).toBe(1200);
    expect(parseAmountMinor("12.5")).toBe(1250);
    expect(parseAmountMinor("12.50")).toBe(1250);
    expect(parseAmountMinor("12,05")).toBe(1205);
    expect(parseAmountMinor(" 0 ")).toBe(0);
  });

  it("refuses anything else", () => {
    for (const text of ["", "abc", "-5", "1.234", "1e3", "12.", ".5", "1 2"]) {
      expect(parseAmountMinor(text)).toBeNull();
    }
  });

  it("refuses an amount over the server ceiling", () => {
    expect(parseAmountMinor("10000000")).toBe(MAX_AMOUNT_MINOR);
    expect(parseAmountMinor("10000001")).toBeNull();
  });
});

describe("quickTenders", () => {
  it("starts with the exact amount and rounds up to notes", () => {
    expect(quickTenders(1250)).toEqual([1250, 1500, 2000, 5000]);
  });

  it("never offers less than the total and has no repeats", () => {
    for (const total of [1, 99, 500, 1999, 2000, 12_345]) {
      const amounts = quickTenders(total);
      expect(amounts[0]).toBe(total);
      expect(new Set(amounts).size).toBe(amounts.length);
      expect(amounts.every((amount) => amount >= total)).toBe(true);
    }
  });
});
