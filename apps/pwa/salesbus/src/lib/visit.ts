// Turns what the driver entered on a stop into the API's visit body. Pure, so the
// rules (what is refused, what is sent) are covered by tests without a screen.

import type { SalesbusVisitCreate } from "@barrelsgd/api-client";
import { parseMoney } from "@/lib/money";

const MAX_QUANTITY = 100_000;
const MAX_NOTE = 500;
const MAX_REASON = 200;

/** One product row as the driver sees it. */
export interface LineEntry {
  readonly priceText: string;
  readonly productId: string;
  readonly quantity: number;
}

export type Built =
  | { readonly ok: true; readonly visit: SalesbusVisitCreate }
  | { readonly ok: false; readonly message: string };

interface Common {
  readonly arrivedAt: string;
  readonly id: string;
  readonly stopId: string;
}

/** A sale at the stop: lines with a quantity, the cash taken and an optional note. */
export function buildVisited(
  common: Common,
  entry: {
    readonly cashText: string;
    readonly lines: readonly LineEntry[];
    readonly note: string;
  }
): Built {
  const lines: NonNullable<SalesbusVisitCreate["lines"]> = [];
  for (const line of entry.lines) {
    if (line.quantity <= 0) {
      continue;
    }
    const price = parseMoney(line.priceText);
    if (price === null || line.quantity > MAX_QUANTITY) {
      return {
        ok: false,
        message: "Check the price and quantity on each product.",
      };
    }
    lines.push({
      product_id: line.productId,
      quantity: line.quantity,
      unit_price_minor: price,
    });
  }
  const cashTyped = entry.cashText.trim();
  const cash = cashTyped === "" ? 0 : parseMoney(cashTyped);
  if (cash === null) {
    return { ok: false, message: "Enter the cash as a number, like 25.50." };
  }
  if (lines.length === 0 && cash === 0) {
    return {
      ok: false,
      message: "Add a product or the cash taken, or skip this stop.",
    };
  }
  const note = entry.note.trim();
  if (note.length > MAX_NOTE) {
    return { ok: false, message: "The note is too long." };
  }
  return {
    ok: true,
    visit: {
      id: common.id,
      stop_id: common.stopId,
      outcome: "visited",
      arrived_at: common.arrivedAt,
      lines,
      cash_collected_minor: cash,
      note: note === "" ? null : note,
    },
  };
}

/** A stop with nobody to serve: needs a short reason. */
export function buildSkipped(common: Common, reason: string): Built {
  const text = reason.trim();
  if (text === "") {
    return { ok: false, message: "Say why the stop was skipped." };
  }
  if (text.length > MAX_REASON) {
    return { ok: false, message: "The reason is too long." };
  }
  return {
    ok: true,
    visit: {
      id: common.id,
      stop_id: common.stopId,
      outcome: "skipped",
      arrived_at: common.arrivedAt,
      skip_reason: text,
    },
  };
}
