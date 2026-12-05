"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ReceiptView } from "@/components/receipt-view";
import { type SaleAttempt, SellScreen } from "@/components/sell-screen";
import { TodayScreen } from "@/components/today-screen";
import { ALERT, BUTTON } from "@/components/ui";
import type { Cart } from "@/lib/cart";
import { type Problem, problemMessage } from "@/lib/problems";
import { type Catalogue, loadCatalogue, type Receipt } from "@/lib/sales-api";
import type { ShopSession } from "@/lib/session";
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
  const [cart, setCart] = useState<Cart>([]);
  const [view, setView] = useState<View>({ name: "sell" });
  const attempt = useRef<SaleAttempt | null>(null);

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
          className="text-pwa-accent min-h-11 self-start font-semibold"
          onClick={onSwitchBusiness}
          type="button"
        >
          Switch business
        </button>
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
          attempt={attempt}
          businessId={business.id}
          cart={cart}
          catalogue={catalogue}
          onCart={setCart}
          onSold={(receipt) => {
            setCart([]);
            setView({ name: "receipt", receipt });
          }}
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
