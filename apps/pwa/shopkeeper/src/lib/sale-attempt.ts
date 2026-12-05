// The sale that may exist on the server: its client id, basket and cash. It is
// kept in this tab's sessionStorage, per business, from the moment it is sent
// until the server gives a definite answer, so leaving the screen, switching
// business or reloading cannot mint a second id for the same sale. Never
// localStorage or IndexedDB (AGENTS.md).

import type { Cart, CartLine } from "@/lib/cart";
import { reportError } from "@/lib/report-error";
import type { SessionStorageLike } from "@/lib/session";

/** The key for one business's attempt. */
export function attemptKey(businessId: string): string {
  return `shopkeeper.sale.${businessId}`;
}

export interface SaleAttempt {
  /** True from the moment the sale is sent until a definite answer: the sale may exist. */
  ambiguous: boolean;
  readonly cart: Cart;
  /** The cash typed, kept so the locked cash step reopens as it was. */
  readonly cashText: string;
  readonly id: string;
  readonly signature: string;
}

function isLine(value: unknown): value is CartLine {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const line = value as Record<string, unknown>;
  const common =
    typeof line.key === "string" &&
    typeof line.unitPriceMinor === "number" &&
    typeof line.quantity === "number";
  if (line.kind === "custom") {
    return common && typeof line.description === "string";
  }
  return (
    line.kind === "unit" &&
    common &&
    typeof line.productId === "string" &&
    typeof line.unitId === "string" &&
    typeof line.unitName === "string" &&
    typeof line.name === "string" &&
    typeof line.zeroRated === "boolean"
  );
}

function parse(text: string): SaleAttempt | null {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== "string" ||
    typeof row.signature !== "string" ||
    typeof row.cashText !== "string" ||
    typeof row.ambiguous !== "boolean" ||
    !Array.isArray(row.cart) ||
    !row.cart.every(isLine)
  ) {
    return null;
  }
  return {
    id: row.id,
    signature: row.signature,
    cashText: row.cashText,
    ambiguous: row.ambiguous,
    cart: row.cart,
  };
}

/** One business's attempt, held in memory and mirrored to sessionStorage. */
export class AttemptSlot {
  private readonly storage: SessionStorageLike | null;
  private readonly key: string;
  private value: SaleAttempt | null = null;

  constructor(storage: SessionStorageLike | null, businessId: string) {
    this.storage = storage;
    this.key = attemptKey(businessId);
    try {
      const text = storage?.getItem(this.key);
      this.value = text ? parse(text) : null;
    } catch {
      this.value = null;
    }
  }

  get current(): SaleAttempt | null {
    return this.value;
  }

  set current(next: SaleAttempt | null) {
    this.value = next;
    this.save();
  }

  /** Writes the attempt again after a field changed. */
  save(): void {
    try {
      if (this.value === null) {
        this.storage?.removeItem(this.key);
      } else {
        this.storage?.setItem(this.key, JSON.stringify(this.value));
      }
    } catch (error) {
      reportError(error, "shopkeeper-storage");
    }
  }
}
