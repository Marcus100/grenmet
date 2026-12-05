"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { ALERT, BUTTON, BUTTON_QUIET, FIELD, NOTICE } from "@/components/ui";
import {
  addLine,
  type Cart,
  type CartLine,
  cartTotal,
  itemCount,
  lineTotal,
  MAX_QUANTITY,
  MAX_SALE_LINES,
  overCeiling,
  setQuantity,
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
  loadUnits,
  type TillProduct,
  type TillUnit,
} from "@/lib/sales-api";
import type { ShopSession } from "@/lib/session";

const SEARCH_RESULTS = 20;

/** What the till knows about the sale being taken. Owned by the till, so it survives leaving this screen. */
export interface SaleState {
  /** True from the moment the sale is sent until a definite answer: the sale may exist. */
  readonly ambiguous: boolean;
  readonly busy: boolean;
  /** The sale exists on the server but cannot be shown: the cashier checks Today, then confirms. */
  readonly notice: "exists" | "recorded" | null;
  readonly problem: Problem | null;
}

interface SellScreenProps {
  readonly businessId: string;
  readonly cart: Cart;
  readonly catalogue: Catalogue;
  /** The cash typed on an earlier try of the sale in flight. */
  readonly initialCash: string;
  readonly onCancelSale: () => void;
  readonly onCart: (next: Cart) => void;
  readonly onConfirmRecorded: () => void;
  readonly onOpenToday: () => void;
  readonly onSubmit: (tenderedMinor: number, cashText: string) => void;
  readonly sale: SaleState;
  readonly session: ShopSession;
}

/** The words for a failed sale. While it may exist, a second tap re-sends the same sale. */
function saleProblemMessage(problem: Problem, mayExist: boolean): string {
  if (mayExist) {
    return "The answer did not arrive. The sale may already be recorded. Tap Complete sale again: it will not charge twice.";
  }
  return problemMessage(problem);
}

/** A basket line's name; a catalogue line also names its unit. */
function lineLabel(line: CartLine): string {
  return line.kind === "unit"
    ? `${line.name} (${line.unitName})`
    : line.description;
}

/** What the cash step says under the field. */
function cashWords(
  tendered: number | null,
  total: number,
  cashText: string
): string {
  if (tendered === null) {
    return cashText.trim() === ""
      ? "Type the cash given, or tap an amount."
      : "Type an amount like 12.50.";
  }
  if (tendered < total) {
    return `Short by ${formatMoney(total - tendered)}.`;
  }
  return `Change ${formatMoney(tendered - total)}`;
}

/** The sell screen: pick, adjust, take cash. One sale is recorded once. */
export function SellScreen({
  businessId,
  cart,
  catalogue,
  initialCash,
  onCancelSale,
  onConfirmRecorded,
  onCart,
  onOpenToday,
  onSubmit,
  sale,
  session,
}: SellScreenProps) {
  const [query, setQuery] = useState("");
  // A sale whose answer was lost stays on the cash step until it is settled.
  const [paying, setPaying] = useState(sale.ambiguous);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const units = useRef(new Map<string, TillUnit[]>());
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const [picking, setPicking] = useState<{
    readonly product: TillProduct;
    readonly units: TillUnit[];
  } | null>(null);

  /** Closes the picker and puts focus back on the product that was tapped. */
  function closePicker(productId: string) {
    setPicking(null);
    tiles.current.get(productId)?.focus();
  }

  async function addProduct(product: TillProduct) {
    setProblem(null);
    setNotice(null);
    if (product.priceMinor === null) {
      setNotice(
        `${product.name} has no price yet. Add it as a custom amount, or ask the owner to set a price.`
      );
      return;
    }
    let options = units.current.get(product.id);
    if (!options) {
      setAdding(product.id);
      const outcome = await loadUnits(session, businessId, product.id);
      setAdding(null);
      if (!outcome.ok) {
        setProblem(outcome.problem);
        return;
      }
      options = outcome.value;
      units.current.set(product.id, options);
    }
    const [only, ...others] = options;
    if (only && others.length === 0) {
      addUnit(product, only);
      return;
    }
    // More than one unit: the cashier picks, smallest first and preselected.
    setPicking({ product, units: options });
  }

  function addUnit(product: TillProduct, unit: TillUnit) {
    if (product.priceMinor === null) {
      return;
    }
    tryAdd(cartRef.current, {
      kind: "unit",
      key: crypto.randomUUID(),
      productId: product.id,
      unitId: unit.id,
      unitName: unit.name,
      name: product.name,
      unitPriceMinor: product.priceMinor * unit.unitsPerUnit,
      zeroRated: product.zeroRated,
      quantity: 1,
    });
  }

  /** Adds a line unless the sale would pass the server's line limit. */
  function tryAdd(base: Cart, line: CartLine) {
    const next = addLine(base, line);
    if (next.length > MAX_SALE_LINES) {
      setNotice(
        `One sale holds at most ${MAX_SALE_LINES} different items. Charge this one first.`
      );
      return;
    }
    onCart(next);
  }

  // The newest basket, so two quick taps on a slow answer both count.
  const cartRef = useRef(cart);
  cartRef.current = cart;

  if (paying) {
    return (
      <PayPanel
        cart={cart}
        initialCash={initialCash}
        onBack={() => setPaying(false)}
        onCancelSale={() => {
          onCancelSale();
          setPaying(false);
        }}
        onConfirmRecorded={() => {
          onConfirmRecorded();
          setPaying(false);
        }}
        onOpenToday={onOpenToday}
        onSubmit={onSubmit}
        sale={sale}
      />
    );
  }

  const search = query.trim().toLowerCase();
  const matches =
    search === ""
      ? catalogue.favourites
      : catalogue.products.filter((product) =>
          product.name.toLowerCase().includes(search)
        );
  const shown = search === "" ? matches : matches.slice(0, SEARCH_RESULTS);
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
                  ref={(element) => {
                    if (element) {
                      tiles.current.set(product.id, element);
                    } else {
                      tiles.current.delete(product.id);
                    }
                  }}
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
        {search !== "" && matches.length > SEARCH_RESULTS ? (
          <p className={NOTICE} role="status">
            Showing {SEARCH_RESULTS} of {matches.length} matches. Type more to
            narrow it down.
          </p>
        ) : null}
        {search !== "" && catalogue.truncated ? (
          <p className={NOTICE} role="status">
            Only the first {catalogue.products.length} products are searchable.
            Use a favourite or a custom amount for the rest.
          </p>
        ) : null}
        {picking ? (
          <UnitPicker
            key={picking.product.id}
            onAdd={(unit) => {
              addUnit(picking.product, unit);
              closePicker(picking.product.id);
            }}
            onCancel={() => closePicker(picking.product.id)}
            product={picking.product}
            units={picking.units}
          />
        ) : null}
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
        onAdd={(description, amountMinor) => {
          setNotice(null);
          tryAdd(cart, {
            kind: "custom",
            key: crypto.randomUUID(),
            description,
            unitPriceMinor: amountMinor,
            quantity: 1,
          });
        }}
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
                    {lineLabel(line)}
                  </span>
                  <span className="text-pwa-muted text-sm">
                    {formatMoney(lineTotal(line))}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    aria-label={`One fewer ${lineLabel(line)}`}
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
                    aria-label={`One more ${lineLabel(line)}`}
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

function UnitPicker(props: {
  readonly onAdd: (unit: TillUnit) => void;
  readonly onCancel: () => void;
  readonly product: TillProduct;
  readonly units: TillUnit[];
}) {
  const [chosen, setChosen] = useState(props.units[0]?.id ?? "");
  const unit = props.units.find((option) => option.id === chosen);
  const box = useRef<HTMLFieldSetElement>(null);
  // Opening the picker moves focus to it and brings it into view.
  useEffect(() => {
    box.current?.focus();
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  const price = props.product.priceMinor ?? 0;
  return (
    <fieldset
      className="border-pwa-rule flex flex-col gap-2 rounded-lg border p-3"
      ref={box}
      tabIndex={-1}
    >
      <legend className="px-1 font-semibold">
        Sell {props.product.name} as
      </legend>
      {props.units.map((option) => (
        <label
          className="border-pwa-rule flex min-h-12 items-center justify-between gap-3 rounded-lg border px-3"
          key={option.id}
        >
          <span className="flex items-center gap-3">
            <input
              checked={chosen === option.id}
              name="unit"
              onChange={() => setChosen(option.id)}
              type="radio"
              value={option.id}
            />
            <span>
              {option.name}
              <span className="text-pwa-muted text-sm">
                {" "}
                ({option.unitsPerUnit} per unit)
              </span>
            </span>
          </span>
          <span className="font-semibold">
            {formatMoney(price * option.unitsPerUnit)}
          </span>
        </label>
      ))}
      <button
        className={BUTTON}
        disabled={!unit}
        onClick={() => unit && props.onAdd(unit)}
        type="button"
      >
        Add selected unit
      </button>
      <button className={BUTTON_QUIET} onClick={props.onCancel} type="button">
        Cancel
      </button>
    </fieldset>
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
  readonly cart: Cart;
  readonly initialCash: string;
  readonly onBack: () => void;
  readonly onCancelSale: () => void;
  readonly onConfirmRecorded: () => void;
  readonly onOpenToday: () => void;
  readonly onSubmit: (tenderedMinor: number, cashText: string) => void;
  readonly sale: SaleState;
}

/** Cash taken and change. A sale that may exist locks the cash until it is settled. */
function PayPanel({
  cart,
  initialCash,
  onBack,
  onCancelSale,
  onConfirmRecorded,
  onOpenToday,
  onSubmit,
  sale,
}: PayPanelProps) {
  const total = cartTotal(cart);
  const [cash, setCash] = useState(initialCash);
  const [cancelling, setCancelling] = useState(false);
  const { ambiguous: locked, busy, problem } = sale;

  const tendered = parseAmountMinor(cash);
  const short = tendered === null || tendered < total;

  function complete() {
    if (busy || tendered === null || tendered < total) {
      return;
    }
    onSubmit(tendered, cash);
  }

  function cancelSale() {
    setCancelling(false);
    onCancelSale();
  }

  if (sale.notice) {
    return (
      <section aria-labelledby="pay-title" className="flex flex-col gap-4">
        <h2 className="text-2xl font-semibold tracking-tight" id="pay-title">
          Sale recorded
        </h2>
        <p className={NOTICE} role="status">
          {sale.notice === "exists"
            ? "This sale already exists. Check Today."
            : "This sale was recorded. Check Today."}
        </p>
        <button
          className={`${BUTTON} w-full`}
          onClick={onOpenToday}
          type="button"
        >
          Open Today
        </button>
        <button
          className={`${BUTTON_QUIET} w-full`}
          onClick={onConfirmRecorded}
          type="button"
        >
          I have checked: start a new sale
        </button>
      </section>
    );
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
          disabled={locked}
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
              disabled={locked}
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
        {cashWords(tendered, total, cash)}
      </p>
      {problem ? (
        <p className={ALERT} role="alert">
          {saleProblemMessage(problem, locked)}
        </p>
      ) : null}
      <button
        className={`${BUTTON} w-full`}
        disabled={busy || short}
        onClick={complete}
        type="button"
      >
        {busy ? "Recording…" : "Complete sale"}
      </button>
      {locked ? (
        <div className="flex flex-col gap-3">
          <p className={NOTICE}>
            This sale may already be recorded, so the cash and basket are
            locked. Tap Complete sale to finish it safely.
          </p>
          {cancelling ? (
            <>
              <p className={NOTICE}>
                Open Today first and check whether this sale is there. If it is,
                do not charge again.
              </p>
              <button
                className={`${BUTTON_QUIET} w-full`}
                disabled={busy}
                onClick={cancelSale}
                type="button"
              >
                Yes, cancel this sale
              </button>
            </>
          ) : (
            <button
              className={`${BUTTON_QUIET} w-full`}
              disabled={busy}
              onClick={() => setCancelling(true)}
              type="button"
            >
              Cancel this sale
            </button>
          )}
        </div>
      ) : (
        <button
          className={`${BUTTON_QUIET} w-full`}
          disabled={busy}
          onClick={onBack}
          type="button"
        >
          Back to basket
        </button>
      )}
    </section>
  );
}
