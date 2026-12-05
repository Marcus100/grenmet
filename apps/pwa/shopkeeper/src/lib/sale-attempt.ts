// The sale that may exist on the server: the exact request body (client id, lines,
// prices, VAT rates, cash) and the basket it came from. It is kept in this tab's
// sessionStorage, per person and business, from the moment it is sent until the
// server gives a definite answer, so leaving the screen, switching business or
// reloading cannot mint a second id or change a byte of the sale. Never
// localStorage or IndexedDB (AGENTS.md).

import { saleCreateSchema } from "@barrelsgd/api-client";
import {
  type Cart,
  type CartLine,
  MAX_QUANTITY,
  MAX_SALE_LINES,
} from "@/lib/cart";
import { MAX_AMOUNT_MINOR } from "@/lib/money";
import { reportError } from "@/lib/report-error";
import type { SessionStorageLike } from "@/lib/session";

/** The key for one person's attempt at one business. */
export function attemptKey(userId: string, businessId: string): string {
  return `shopkeeper.sale.${userId}.${businessId}`;
}

/** The request body of a sale, exactly as it is sent. */
export type SaleBody = ReturnType<typeof saleCreateSchema.parse>;

export interface SaleAttempt {
  /** True from the moment the sale is sent until a definite answer: the sale may exist. */
  ambiguous: boolean;
  /** The request body, built once and re-sent unchanged. */
  readonly body: SaleBody;
  readonly cart: Cart;
  /** The cash typed, kept so the locked cash step reopens as it was. */
  readonly cashText: string;
}

function whole(value: unknown, max: number): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= 0 &&
    (value as number) <= max
  );
}

function isLine(value: unknown): value is CartLine {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const line = value as Record<string, unknown>;
  const common =
    typeof line.key === "string" &&
    whole(line.unitPriceMinor, MAX_AMOUNT_MINOR) &&
    whole(line.quantity, MAX_QUANTITY) &&
    (line.quantity as number) >= 1;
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

/** A stored attempt, or null when it does not meet the server's limits. */
export function parseAttempt(text: string): SaleAttempt | null {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const body = saleCreateSchema.safeParse(row.body);
  if (
    !body.success ||
    typeof row.cashText !== "string" ||
    typeof row.ambiguous !== "boolean" ||
    !Array.isArray(row.cart) ||
    row.cart.length < 1 ||
    row.cart.length > MAX_SALE_LINES ||
    !row.cart.every(isLine)
  ) {
    return null;
  }
  return {
    ambiguous: row.ambiguous,
    // The stored object, not the parsed one: the resend must be byte-identical.
    body: row.body as SaleBody,
    cashText: row.cashText,
    cart: row.cart,
  };
}

/** One attempt, held in memory and mirrored to sessionStorage when it can be. */
export class AttemptSlot {
  private readonly storage: SessionStorageLike | null;
  private readonly key: string | null;
  private value: SaleAttempt | null = null;

  /** Without a user id nothing is written: the lock then lives in memory only. */
  constructor(
    storage: SessionStorageLike | null,
    userId: string | null,
    businessId: string
  ) {
    this.storage = storage;
    this.key = userId === null ? null : attemptKey(userId, businessId);
    if (this.key === null) {
      return;
    }
    try {
      const text = storage?.getItem(this.key);
      this.value = text ? parseAttempt(text) : null;
      if (text && this.value === null) {
        storage?.removeItem(this.key);
      }
    } catch {
      this.value = null;
      try {
        storage?.removeItem(this.key);
      } catch {
        // Nothing more can be done; the unreadable value stays unused.
      }
    }
  }

  get current(): SaleAttempt | null {
    return this.value;
  }

  set current(next: SaleAttempt | null) {
    this.value = next;
    this.save();
  }

  /** Writes the attempt again after a field changed. A failure keeps the in-memory lock. */
  save(): void {
    if (this.key === null) {
      return;
    }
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
