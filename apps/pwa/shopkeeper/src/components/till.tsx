"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ReceiptView } from "@/components/receipt-view";
import {
  isAmbiguous,
  type SaleState,
  SellScreen,
} from "@/components/sell-screen";
import { TodayScreen } from "@/components/today-screen";
import { ALERT, BUTTON } from "@/components/ui";
import { type Cart, toSaleBody } from "@/lib/cart";
import { type Problem, problemMessage } from "@/lib/problems";
import { AttemptSlot } from "@/lib/sale-attempt";
import {
  type Catalogue,
  loadCatalogue,
  type Receipt,
  recordSale,
} from "@/lib/sales-api";
import { browserSessionStorage, type ShopSession } from "@/lib/session";
import type { BusinessChoice } from "@/lib/shop-api";

type View =
  | { readonly name: "sell" }
  | { readonly name: "receipt"; readonly receipt: Receipt }
  | { readonly name: "today" };

interface TillProps {
  readonly business: BusinessChoice;
  readonly onSwitchBusiness: () => void;
  readonly session: ShopSession;
}

/**
 * The till for one business: Sell and Today, a receipt after each sale. The
 * basket and the sale in flight live here, so switching tabs loses neither.
 */
export function Till({ business, onSwitchBusiness, session }: TillProps) {
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  // A sale that may already exist is restored from this tab's sessionStorage, so
  // switching business or reloading cannot mint a second id for it.
  const [slot] = useState(
    () => new AttemptSlot(browserSessionStorage(), business.id)
  );
  const [cart, setCart] = useState<Cart>(() =>
    slot.current?.ambiguous ? slot.current.cart : []
  );
  const [view, setView] = useState<View>({ name: "sell" });
  const [sale, setSale] = useState<SaleState>(() => ({
    ambiguous: slot.current?.ambiguous === true,
    busy: false,
    problem: null,
  }));
  // One send at a time, whatever React has rendered yet. The send lives here, not in
  // the cash screen, so a tab switch cannot lose its answer.
  const sending = useRef(false);

  async function submitSale(tenderedMinor: number, cashText: string) {
    if (sending.current || !catalogue) {
      return;
    }
    sending.current = true;
    const { vat } = catalogue;
    // An attempt left by a lost answer keeps its id (the cash and basket are locked,
    // and the server refuses a different body under the same id).
    const attempt = slot.current ?? {
      id: crypto.randomUUID(),
      signature: JSON.stringify(toSaleBody(cart, vat, "", tenderedMinor)),
      ambiguous: true,
      cashText,
      cart,
    };
    // Marked as possibly recorded BEFORE the request leaves, until a definite answer.
    attempt.ambiguous = true;
    slot.current = attempt;
    setSale({ ambiguous: true, busy: true, problem: null });
    const outcome = await recordSale(session, business.id, {
      cart: attempt.cart,
      saleId: attempt.id,
      tenderedMinor,
      vat,
    });
    sending.current = false;
    if (outcome.ok) {
      slot.current = null;
      setCart([]);
      setSale({ ambiguous: false, busy: false, problem: null });
      setView({ name: "receipt", receipt: outcome.value });
      return;
    }
    if (isAmbiguous(outcome.problem)) {
      setSale({ ambiguous: true, busy: false, problem: outcome.problem });
      return;
    }
    // A definite refusal: nothing was recorded, so the next try is a new sale.
    slot.current = null;
    setSale({ ambiguous: false, busy: false, problem: outcome.problem });
  }

  function cancelSale() {
    slot.current = null;
    setSale({ ambiguous: false, busy: false, problem: null });
  }

  const load = useCallback(async () => {
    setProblem(null);
    setCatalogue(null);
    const outcome = await loadCatalogue(session, business.id);
    if (outcome.ok) {
      setCatalogue(outcome.value);
    } else {
      setProblem(outcome.problem);
    }
  }, [session, business.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const tab = view.name === "today" ? "today" : "sell";

  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="text-pwa-muted text-sm">Business</p>
        <p className="text-lg font-semibold break-words">{business.name}</p>
        <button
          className="text-pwa-accent min-h-11 self-start font-semibold disabled:opacity-60"
          disabled={sale.ambiguous}
          onClick={onSwitchBusiness}
          type="button"
        >
          Switch business
        </button>
        {sale.ambiguous ? (
          <p className="text-pwa-muted text-sm">
            Settle the sale in progress first: finish it or cancel it on the
            Sell tab.
          </p>
        ) : null}
      </div>

      {view.name === "today" ? (
        <TodayScreen
          businessId={business.id}
          businessName={business.name}
          session={session}
        />
      ) : null}

      {view.name === "receipt" ? (
        <div className="flex flex-col gap-4">
          <p className="font-semibold" role="status">
            Sale recorded.
          </p>
          <ReceiptView businessName={business.name} receipt={view.receipt} />
          <button
            className={BUTTON}
            onClick={() => setView({ name: "sell" })}
            type="button"
          >
            New sale
          </button>
        </div>
      ) : null}

      {view.name === "sell" && problem ? (
        <div className="flex flex-col gap-3">
          <p className={ALERT} role="alert">
            {problemMessage(problem)}
          </p>
          <button className={BUTTON} onClick={() => void load()} type="button">
            Try again
          </button>
        </div>
      ) : null}
      {view.name === "sell" && !problem && catalogue === null ? (
        <p className="text-pwa-muted text-base" role="status">
          Loading products…
        </p>
      ) : null}
      {view.name === "sell" && catalogue ? (
        <SellScreen
          businessId={business.id}
          cart={cart}
          catalogue={catalogue}
          initialCash={slot.current?.cashText ?? ""}
          onCancelSale={cancelSale}
          onCart={setCart}
          onSubmit={(tendered, cashText) => void submitSale(tendered, cashText)}
          sale={sale}
          session={session}
        />
      ) : null}

      <nav
        aria-label="Shop Keeper"
        className="bg-pwa-background border-pwa-rule fixed inset-x-0 bottom-0 z-20 border-t pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto grid h-16 w-full max-w-xl grid-cols-2">
          <TabButton
            current={tab === "sell"}
            label="Sell"
            onClick={() => setView({ name: "sell" })}
          />
          <TabButton
            current={tab === "today"}
            label="Today"
            onClick={() => setView({ name: "today" })}
          />
        </div>
      </nav>
    </>
  );
}

function TabButton(props: {
  readonly current: boolean;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      aria-current={props.current ? "page" : undefined}
      className={`min-h-12 text-base font-semibold ${props.current ? "text-pwa-accent" : "text-pwa-muted"}`}
      onClick={props.onClick}
      type="button"
    >
      {props.label}
    </button>
  );
}
