import { describe, expect, it } from "vitest";
import { buildSkipped, buildVisited } from "@/lib/visit";

const COMMON = {
  id: "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
  stopId: "1b2c3d4e-5f60-4a7b-8c8d-9e0f1a2b3c4d",
  arrivedAt: "2026-12-05T14:00:00.000Z",
};
const MILK = "9f1e2d3c-4b5a-4698-8a7b-6c5d4e3f2a1b";

describe("buildVisited", () => {
  it("keeps only lines with a quantity and sends minor units", () => {
    const built = buildVisited(COMMON, {
      cashText: "25.5",
      note: " left at the back ",
      lines: [
        { productId: MILK, quantity: 2, priceText: "12.50" },
        { productId: "other", quantity: 0, priceText: "3.00" },
      ],
    });
    expect(built).toEqual({
      ok: true,
      visit: {
        id: COMMON.id,
        stop_id: COMMON.stopId,
        outcome: "visited",
        arrived_at: COMMON.arrivedAt,
        lines: [{ product_id: MILK, quantity: 2, unit_price_minor: 1250 }],
        cash_collected_minor: 2550,
        note: "left at the back",
      },
    });
  });

  it("accepts cash alone and sends no note when it is blank", () => {
    const built = buildVisited(COMMON, {
      cashText: "10",
      note: " ",
      lines: [],
    });
    expect(built.ok && built.visit.note).toBeNull();
    expect(built.ok && built.visit.cash_collected_minor).toBe(1000);
  });

  it("refuses an empty stop, a bad price and bad cash", () => {
    expect(buildVisited(COMMON, { cashText: "", note: "", lines: [] }).ok).toBe(
      false
    );
    expect(
      buildVisited(COMMON, {
        cashText: "",
        note: "",
        lines: [{ productId: MILK, quantity: 1, priceText: "x" }],
      }).ok
    ).toBe(false);
    expect(
      buildVisited(COMMON, { cashText: "-3", note: "", lines: [] }).ok
    ).toBe(false);
  });
});

describe("buildSkipped", () => {
  it("needs a reason and sends no lines or cash", () => {
    expect(buildSkipped(COMMON, "  ").ok).toBe(false);
    expect(buildSkipped(COMMON, "shut for the day")).toEqual({
      ok: true,
      visit: {
        id: COMMON.id,
        stop_id: COMMON.stopId,
        outcome: "skipped",
        arrived_at: COMMON.arrivedAt,
        skip_reason: "shut for the day",
      },
    });
  });
});
