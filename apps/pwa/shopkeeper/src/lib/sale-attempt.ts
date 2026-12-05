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
  /** The request body, built once; a retry after the server has no record keeps its id. */
  readonly body: SaleBody;
  readonly cart: Cart;
  /** The cash typed, kept so the locked cash step reopens as it was. */
  readonly cashText: string;
  /**
   * True when the sale was changed after an earlier send under the same id. The
   * server may then hold the earlier version, so its receipt says so. Display only.
   */
  readonly edited?: true;
  /**
   * True once any send of this attempt may have left the phone. A stored attempt
   * is always sent: it is only ever written just before the request.
   */
  readonly sent: boolean;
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
    typeof row.sent !== "boolean" ||
    !Array.isArray(row.cart) ||
    row.cart.length < 1 ||
    row.cart.length > MAX_SALE_LINES ||
    !row.cart.every(isLine)
  ) {
    return null;
  }
  return {
    sent: row.sent,
    // The stored object, not the parsed one: the resend must be byte-identical.
    body: row.body as SaleBody,
    cashText: row.cashText,
    cart: row.cart,
    ...(row.edited === true ? { edited: true as const } : {}),
  };
}

/** A value held in memory and mirrored to sessionStorage when it can be. */
class Slot<T> {
  private readonly storage: SessionStorageLike | null;
  private readonly key: string | null;
  private value: T | null = null;

  /** Without a user id nothing is written: the lock then lives in memory only. */
  constructor(
    storage: SessionStorageLike | null,
    key: string | null,
    parseValue: (text: string) => T | null
  ) {
    this.storage = storage;
    this.key = key;
    if (key === null) {
      return;
    }
    try {
      const text = storage?.getItem(key);
      this.value = text ? parseValue(text) : null;
      if (text && this.value === null) {
        storage?.removeItem(key);
      }
    } catch {
      this.value = null;
      try {
        storage?.removeItem(key);
      } catch {
        // Nothing more can be done; the unreadable value stays unused.
      }
    }
  }

  get current(): T | null {
    return this.value;
  }

  /** Sets the value and writes it. A failed write keeps the in-memory value. */
  set current(next: T | null) {
    this.value = next;
    if (this.key === null) {
      return;
    }
    try {
      if (next === null) {
        this.storage?.removeItem(this.key);
      } else {
        this.storage?.setItem(this.key, JSON.stringify(next));
      }
    } catch (error) {
      reportError(error, "shopkeeper-storage");
    }
  }
}

export type AttemptSlot = Slot<SaleAttempt>;

/** The sale attempt of this person at this business. */
export function saleSlot(
  storage: SessionStorageLike | null,
  userId: string | null,
  businessId: string
): AttemptSlot {
  return new Slot(
    storage,
    userId === null ? null : attemptKey(userId, businessId),
    parseAttempt
  );
}

/** A void that may have left the phone: the client id it was sent under. */
export interface VoidAttempt {
  readonly voidId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function parseVoid(text: string): VoidAttempt | null {
  const value: unknown = JSON.parse(text);
  const id =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>).voidId
      : null;
  return typeof id === "string" && UUID.test(id) ? { voidId: id } : null;
}

/** The void attempt of this person for one sale. */
export function voidSlot(
  storage: SessionStorageLike | null,
  userId: string | null,
  businessId: string,
  saleId: string
): Slot<VoidAttempt> {
  return new Slot(
    storage,
    userId === null
      ? null
      : `shopkeeper.void.${userId}.${businessId}.${saleId}`,
    parseVoid
  );
}
