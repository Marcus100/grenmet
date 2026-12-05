"use client";

import { type FormEvent, type RefObject, useRef, useState } from "react";
import { ALERT, BUTTON, BUTTON_QUIET, FIELD, NOTICE } from "@/components/ui";
import {
  addLine,
  type Cart,
  cartTotal,
  itemCount,
  lineTotal,
  MAX_QUANTITY,
  overCeiling,
  setQuantity,
  toSaleBody,
  type VatRule,
} from "@/lib/cart";
import {
  formatMoney,
  formatPrice,
  parseAmountMinor,
  quickTenders,
} from "@/lib/money";
import { type Problem, problemMessage } from "@/lib/problems";
import {
  type Catalogue,
  loadSmallestUnit,
  type Receipt,
  recordSale,
  type TillProduct,
  type TillUnit,
} from "@/lib/sales-api";
import type { ShopSession } from "@/lib/session";

const SEARCH_RESULTS = 20;

/** The sale in flight: its client id and what it contains. Owned by the till so it survives leaving this screen. */
export interface SaleAttempt {
  readonly id: string;
  readonly signature: string;
}

interface SellScreenProps {
  readonly attempt: RefObject<SaleAttempt | null>;
  readonly businessId: string;
  readonly cart: Cart;
  readonly catalogue: Catalogue;
  readonly onCart: (next: Cart) => void;
  readonly onSold: (receipt: Receipt) => void;
  readonly session: ShopSession;
}

/** The words for a failed sale. A lost answer says what a second tap does. */
function saleProblemMessage(problem: Problem): string {
  if (problem.kind === "no-signal") {
    return "No connection. The sale may already be recorded. Tap Complete sale again: it will not charge twice.";
  }
  return problemMessage(problem);
}

/** What the cash step says under the field. */
function cashWords(tendered: number | null, total: number): string {
  if (tendered === null) {
    return "Type the cash given, or tap an amount.";
  }
  if (tendered < total) {
    return `Short by ${formatMoney(total - tendered)}.`;
  }
  return `Change ${formatMoney(tendered - total)}`;
}

/** The sell screen: pick, adjust, take cash. One sale is recorded once. */
export function SellScreen({
  attempt,
  businessId,
  cart,
  catalogue,
  onCart,
  onSold,
  session,
}: SellScreenProps) {
  const [query, setQuery] = useState("");
  const [paying, setPaying] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const units = useRef(new Map<string, TillUnit>());

  async function addProduct(product: TillProduct) {
    setProblem(null);
    setNotice(null);
    if (product.priceMinor === null) {
      setNotice(
        `${product.name} has no price yet. Add it as a custom amount, or ask the owner to set a price.`
      );
      return;
    }
    let unit = units.current.get(product.id);
    if (!unit) {
      setAdding(product.id);
      const outcome = await loadSmallestUnit(session, businessId, product.id);
      setAdding(null);
      if (!outcome.ok) {
        setProblem(outcome.problem);
        return;
      }
      unit = outcome.value;
      units.current.set(product.id, unit);
    }
    const priceMinor = product.priceMinor;
    onCart(
      addLine(cartRef.current, {
        kind: "unit",
        key: crypto.randomUUID(),
        productId: product.id,
        unitId: unit.id,
        name: product.name,
        unitPriceMinor: priceMinor * unit.unitsPerUnit,
        zeroRated: product.zeroRated,
        quantity: 1,
      })
    );
  }
  // The newest basket, so two quick taps on a slow answer both count.
  const cartRef = useRef(cart);
  cartRef.current = cart;

  if (paying) {
    return (
      <PayPanel
        attempt={attempt}
        businessId={businessId}
        cart={cart}
        onBack={() => setPaying(false)}
        onSold={onSold}
        session={session}
        vat={catalogue.vat}
      />
    );
  }

  const search = query.trim().toLowerCase();
  const shown =
    search === ""
      ? catalogue.favourites
      : catalogue.products
          .filter((product) => product.name.toLowerCase().includes(search))
          .slice(0, SEARCH_RESULTS);
  const total = cartTotal(cart);

  return (
    <div className="flex flex-col gap-6 pb-28">
      <section aria-labelledby="pick-title" className="flex flex-col gap-3">
        <h2 className="text-2xl font-semibold tracking-tight" id="pick-title">
          Sell
        </h2>
        <label className="flex flex-col gap-1">
          <span className="text-pwa-muted text-sm">Search products</span>
          <input
            autoComplete="off"
            className={FIELD}
            onChange={(event) => setQuery(event.target.value)}
            type="search"
            value={query}
          />
        </label>
        <h3 className="font-semibold">
          {search === "" ? "Favourites" : "Matching products"}
        </h3>
        {shown.length === 0 ? (
          <p className={NOTICE} role="status">
            {search === ""
              ? "No favourites yet. Search for a product above, or add a custom amount below."
              : "No product matches that. Add it as a custom amount below."}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-2">
            {shown.map((product) => (
              <li key={product.id}>
                <button
                  className="border-pwa-rule bg-pwa-surface flex min-h-20 w-full flex-col items-start justify-between gap-1 rounded-lg border p-3 text-left disabled:opacity-60"
                  disabled={adding === product.id}
                  onClick={() => void addProduct(product)}
                  type="button"
                >
                  <span className="font-semibold break-words">
                    {product.name}
                  </span>
                  <span className="text-pwa-muted text-sm">
                    {formatPrice(product.priceMinor, product.currency)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {notice ? (
          <p className={NOTICE} role="status">
            {notice}
          </p>
        ) : null}
        {problem ? (
          <p className={ALERT} role="alert">
            {problemMessage(problem)}
          </p>
        ) : null}
      </section>

      <CustomAmount
        onAdd={(description, amountMinor) =>
          onCart(
            addLine(cart, {
              kind: "custom",
              key: crypto.randomUUID(),
              description,
              unitPriceMinor: amountMinor,
              quantity: 1,
            })
          )
        }
      />

      <section aria-labelledby="basket-title" className="flex flex-col gap-3">
        <h3 className="font-semibold" id="basket-title">
          Basket
        </h3>
        {cart.length === 0 ? (
          <p className={NOTICE} role="status">
            Nothing in the basket yet. Tap a product to add it.
          </p>
        ) : (
          <ul className="divide-pwa-rule flex flex-col divide-y">
            {cart.map((line) => (
              <li
                className="flex items-center justify-between gap-3 py-2"
                key={line.key}
              >
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold break-words">
                    {line.kind === "unit" ? line.name : line.description}
                  </span>
                  <span className="text-pwa-muted text-sm">
                    {formatMoney(lineTotal(line))}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    aria-label="One fewer"
                    className={`${BUTTON_QUIET} min-w-12 px-0`}
                    onClick={() =>
                      onCart(setQuantity(cart, line.key, line.quantity - 1))
                    }
                    type="button"
                  >
                    -
                  </button>
                  <span aria-live="polite" className="min-w-8 text-center">
                    {line.quantity}
                  </span>
                  <button
                    aria-label="One more"
                    className={`${BUTTON_QUIET} min-w-12 px-0`}
                    disabled={line.quantity >= MAX_QUANTITY}
                    onClick={() =>
                      onCart(setQuantity(cart, line.key, line.quantity + 1))
                    }
                    type="button"
                  >
                    +
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {cart.length > 0 ? (
          <button
            className="text-pwa-accent min-h-11 self-start font-semibold"
            onClick={() => onCart([])}
            type="button"
          >
            Clear basket
          </button>
        ) : null}
      </section>

      <div className="bg-pwa-background border-pwa-rule fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 border-t px-5 py-3">
        <div className="mx-auto w-full max-w-xl">
          {overCeiling(cart) ? (
            <p className={ALERT} role="alert">
              That total is too large for one sale. Remove something.
            </p>
          ) : (
            <button
              className={`${BUTTON} w-full`}
              disabled={cart.length === 0}
              onClick={() => setPaying(true)}
              type="button"
            >
              {cart.length === 0
                ? "Charge"
                : `Charge ${formatMoney(total)} (${itemCount(cart)} items)`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function CustomAmount(props: {
  readonly onAdd: (description: string, amountMinor: number) => void;
}) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amountMinor = parseAmountMinor(amount);
    if (amountMinor === null || amountMinor === 0) {
      setError("Type an amount like 12.50.");
      return;
    }
    setError(null);
    props.onAdd(description.trim() || "Custom amount", amountMinor);
    setDescription("");
    setAmount("");
  }

  return (
    <form
      aria-labelledby="custom-title"
      className="flex flex-col gap-3"
      onSubmit={submit}
    >
      <h3 className="font-semibold" id="custom-title">
        Custom amount
      </h3>
      <label className="flex flex-col gap-1">
        <span className="text-pwa-muted text-sm">What is it? (optional)</span>
        <input
          className={FIELD}
          maxLength={200}
          onChange={(event) => setDescription(event.target.value)}
          value={description}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-pwa-muted text-sm">Price (XCD)</span>
        <input
          className={FIELD}
          inputMode="decimal"
          onChange={(event) => setAmount(event.target.value)}
          value={amount}
        />
      </label>
      {error ? (
        <p className="text-pwa-bad text-sm" role="alert">
          {error}
        </p>
      ) : null}
      <button className={BUTTON_QUIET} type="submit">
        Add to basket
      </button>
    </form>
  );
}

interface PayPanelProps {
  readonly attempt: RefObject<SaleAttempt | null>;
  readonly businessId: string;
  readonly cart: Cart;
  readonly onBack: () => void;
  readonly onSold: (receipt: Receipt) => void;
  readonly session: ShopSession;
  readonly vat: VatRule;
}

/** Cash taken and change. A retry of the same sale re-sends the same id. */
function PayPanel({
  attempt,
  businessId,
  cart,
  onBack,
  onSold,
  session,
  vat,
}: PayPanelProps) {
  const total = cartTotal(cart);
  const [cash, setCash] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // One tap at a time, whatever React has rendered yet.
  const sending = useRef(false);
  // The attempt's id is reused while the sale (lines and cash) is the same, so a
  // second tap after a lost answer cannot record a second sale.

  const tendered = parseAmountMinor(cash);
  const short = tendered === null || tendered < total;

  async function complete() {
    if (sending.current || tendered === null || tendered < total) {
      return;
    }
    sending.current = true;
    setBusy(true);
    setProblem(null);
    const signature = JSON.stringify(toSaleBody(cart, vat, "", tendered));
    const current =
      attempt.current?.signature === signature
        ? attempt.current
        : { id: crypto.randomUUID(), signature };
    attempt.current = current;
    const outcome = await recordSale(session, businessId, {
      cart,
      saleId: current.id,
      tenderedMinor: tendered,
      vat,
    });
    sending.current = false;
    setBusy(false);
    if (outcome.ok) {
      attempt.current = null;
      onSold(outcome.value);
      return;
    }
    setProblem(outcome.problem);
  }

  return (
    <section aria-labelledby="pay-title" className="flex flex-col gap-4">
      <h2 className="text-2xl font-semibold tracking-tight" id="pay-title">
        Cash
      </h2>
      <p className="text-3xl font-semibold">{formatMoney(total)}</p>
      <label className="flex flex-col gap-1">
        <span className="text-pwa-muted text-sm">Cash given (XCD)</span>
        <input
          className={FIELD}
          inputMode="decimal"
          onChange={(event) => setCash(event.target.value)}
          value={cash}
        />
      </label>
      <ul className="grid grid-cols-2 gap-2">
        {quickTenders(total).map((amount) => (
          <li key={amount}>
            <button
              className={`${BUTTON_QUIET} w-full`}
              onClick={() => setCash((amount / 100).toFixed(2))}
              type="button"
            >
              {amount === total ? "Exact " : ""}
              {formatMoney(amount)}
            </button>
          </li>
        ))}
      </ul>
      <p aria-live="polite" className={NOTICE} role="status">
        {cashWords(tendered, total)}
      </p>
      {problem ? (
        <p className={ALERT} role="alert">
          {saleProblemMessage(problem)}
        </p>
      ) : null}
      <button
        className={`${BUTTON} w-full`}
        disabled={busy || short}
        onClick={() => void complete()}
        type="button"
      >
        {busy ? "Recording…" : "Complete sale"}
      </button>
      <button
        className={`${BUTTON_QUIET} w-full`}
        disabled={busy}
        onClick={onBack}
        type="button"
      >
        Back to basket
      </button>
    </section>
  );
}
