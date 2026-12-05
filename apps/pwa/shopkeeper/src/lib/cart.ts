// The till's basket. Pure functions, so every rule has a test. A line is either
// a catalogue unit or a custom amount; the server derives VAT and checks it.

import { MAX_AMOUNT_MINOR } from "@/lib/money";

/** The server's most lines in one sale. */
export const MAX_SALE_LINES = 100;

/** The server's per-line quantity ceiling. */
export const MAX_QUANTITY = 10_000;

export type CartLine =
  | {
      readonly kind: "unit";
      readonly key: string;
      readonly productId: string;
      readonly unitId: string;
      readonly unitName: string;
      readonly name: string;
      readonly unitPriceMinor: number;
      readonly zeroRated: boolean;
      readonly quantity: number;
    }
  | {
      readonly kind: "custom";
      readonly key: string;
      readonly description: string;
      readonly unitPriceMinor: number;
      readonly quantity: number;
    };

export type Cart = readonly CartLine[];

export interface VatRule {
  readonly registered: boolean;
  readonly standardRateBp: number;
}

/** Adds a line; the same catalogue unit at the same price merges into one line. */
export function addLine(cart: Cart, line: CartLine): Cart {
  const same = cart.find(
    (existing) =>
      existing.kind === "unit" &&
      line.kind === "unit" &&
      existing.unitId === line.unitId &&
      existing.unitPriceMinor === line.unitPriceMinor
  );
  if (!same) {
    return [...cart, line];
  }
  return cart.map((existing) =>
    existing.key === same.key
      ? {
          ...existing,
          quantity: Math.min(MAX_QUANTITY, existing.quantity + line.quantity),
        }
      : existing
  );
}

/** Sets a quantity; zero or less removes the line. */
export function setQuantity(cart: Cart, key: string, quantity: number): Cart {
  if (quantity <= 0) {
    return cart.filter((line) => line.key !== key);
  }
  return cart.map((line) =>
    line.key === key
      ? { ...line, quantity: Math.min(MAX_QUANTITY, quantity) }
      : line
  );
}

export function lineTotal(line: CartLine): number {
  return line.quantity * line.unitPriceMinor;
}

export function cartTotal(cart: Cart): number {
  return cart.reduce((sum, line) => sum + lineTotal(line), 0);
}

export function itemCount(cart: Cart): number {
  return cart.reduce((sum, line) => sum + line.quantity, 0);
}

/** True when the basket would be refused for size before it is sent. */
export function overCeiling(cart: Cart): boolean {
  return (
    cartTotal(cart) > MAX_AMOUNT_MINOR ||
    cart.some((line) => lineTotal(line) > MAX_AMOUNT_MINOR)
  );
}

/** The VAT rate the server will derive for a line (it refuses any other). */
export function vatRateBp(line: CartLine, vat: VatRule): number {
  if (!vat.registered || (line.kind === "unit" && line.zeroRated)) {
    return 0;
  }
  return vat.standardRateBp;
}

/** The request body for a sale, with the client id that makes a retry safe. */
export function toSaleBody(
  cart: Cart,
  vat: VatRule,
  saleId: string,
  tenderedMinor: number
) {
  return {
    id: saleId,
    tendered_minor: tenderedMinor,
    lines: cart.map((line) =>
      line.kind === "unit"
        ? {
            product_unit_id: line.unitId,
            quantity: line.quantity,
            unit_price_minor: line.unitPriceMinor,
            vat_rate_bp: vatRateBp(line, vat),
          }
        : {
            description: line.description,
            quantity: line.quantity,
            unit_price_minor: line.unitPriceMinor,
            vat_rate_bp: vatRateBp(line, vat),
          }
    ),
  };
}
