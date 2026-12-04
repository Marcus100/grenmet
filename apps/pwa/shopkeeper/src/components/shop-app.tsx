"use client";

import { useEffect, useState } from "react";
import { BusinessPicker } from "@/components/business-picker";
import { ProductList } from "@/components/product-list";
import { SignInScreen } from "@/components/sign-in-screen";
import { env } from "@/env";
import type { Problem } from "@/lib/problems";
import {
  browserSessionStorage,
  type EndReason,
  ShopSession,
} from "@/lib/session";
import {
  type BusinessChoice,
  listBusinesses,
  listProducts,
  type ProductChoice,
} from "@/lib/shop-api";

/** What the one screen on the phone shows. Only one is ever on screen. */
type Screen =
  | { readonly name: "checking" }
  | { readonly name: "not-connected" }
  | { readonly name: "sign-in"; readonly notice: string | null }
  | {
      readonly name: "businesses";
      readonly businesses: BusinessChoice[] | null;
      readonly problem: Problem | null;
    }
  | {
      readonly name: "products";
      readonly business: BusinessChoice;
      readonly products: ProductChoice[] | null;
      readonly problem: Problem | null;
    };

const ENDED_NOTICE: Record<EndReason, string> = {
  expired: "Your Shop Keeper session has ended. Sign in again.",
  dropped: "You were signed out because the connection dropped. Sign in again.",
};

/**
 * Shop Keeper's first screens: sign in, pick a business, read its products.
 * Session state lives in this tab only (sessionStorage); nothing is stored in
 * localStorage or IndexedDB (docs/design/shopkeeper.md).
 */
export function ShopApp() {
  // Renders the same placeholder on the server and the first browser paint; the
  // session is read only after mount, so no stored value reaches the server render.
  const [screen, setScreen] = useState<Screen>({ name: "checking" });
  const [session, setSession] = useState<ShopSession | null>(null);

  useEffect(() => {
    const origin = env.API_URL;
    if (origin === null) {
      setScreen({ name: "not-connected" });
      return;
    }
    const session = new ShopSession({
      origin,
      storage: browserSessionStorage(),
    });
    setSession(session);
    const stop = session.onEnded((reason) =>
      setScreen({ name: "sign-in", notice: ENDED_NOTICE[reason] })
    );
    if (session.hasSession()) {
      void openBusinesses(session, setScreen, true);
    } else {
      setScreen({ name: "sign-in", notice: null });
    }
    return stop;
  }, []);

  async function pickBusiness(business: BusinessChoice) {
    if (!session) {
      return;
    }
    session.chooseBusiness(business.id);
    await openProducts(session, business, setScreen);
  }

  async function signOut() {
    if (session) {
      await session.signOut();
    }
    setScreen({ name: "sign-in", notice: null });
  }

  return (
    <main className="pwa-screen mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-6 px-5 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between gap-3">
        <p className="text-lg font-semibold">Shop Keeper</p>
        {screen.name === "businesses" || screen.name === "products" ? (
          <button
            className="text-pwa-accent min-h-11 font-semibold"
            onClick={signOut}
            type="button"
          >
            Sign out
          </button>
        ) : null}
      </header>

      {screen.name === "checking" ? (
        <p className="text-pwa-muted text-base" role="status">
          Loading…
        </p>
      ) : null}

      {screen.name === "not-connected" ? (
        <p className="bg-pwa-surface rounded-lg p-3 text-base" role="status">
          Shop Keeper is not connected to its service, so it cannot sign you in
          yet.
        </p>
      ) : null}

      {screen.name === "sign-in" && session ? (
        <SignInScreen
          notice={screen.notice}
          onSignedIn={() => void openBusinesses(session, setScreen, true)}
          session={session}
        />
      ) : null}

      {screen.name === "businesses" && session ? (
        <BusinessPicker
          businesses={screen.businesses}
          onPick={(business) => void pickBusiness(business)}
          onRetry={() => void openBusinesses(session, setScreen, false)}
          problem={screen.problem}
        />
      ) : null}

      {screen.name === "products" && session ? (
        <>
          <div className="flex flex-col gap-1">
            <p className="text-pwa-muted text-sm">Business</p>
            <p className="text-lg font-semibold break-words">
              {screen.business.name}
            </p>
            <button
              className="text-pwa-accent min-h-11 self-start font-semibold"
              onClick={() => void openBusinesses(session, setScreen, false)}
              type="button"
            >
              Switch business
            </button>
          </div>
          <ProductList
            onRetry={() =>
              void openProducts(session, screen.business, setScreen)
            }
            problem={screen.problem}
            products={screen.products}
          />
        </>
      ) : null}
    </main>
  );
}

type Setter = (screen: Screen) => void;

/**
 * Loads the businesses. On a fresh load (`resume`) a business chosen earlier in
 * this tab opens straight away. Any ended session returns to sign-in.
 */
async function openBusinesses(
  session: ShopSession,
  setScreen: Setter,
  resume: boolean
): Promise<void> {
  setScreen({ name: "businesses", businesses: null, problem: null });
  const outcome = await listBusinesses(session);
  if (!outcome.ok) {
    if (outcome.problem.kind === "session-ended") {
      setScreen({ name: "sign-in", notice: ENDED_NOTICE.expired });
      return;
    }
    setScreen({
      name: "businesses",
      businesses: null,
      problem: outcome.problem,
    });
    return;
  }
  const chosen = resume ? session.chosenBusiness() : null;
  const business = outcome.value.find((row) => row.id === chosen);
  if (business) {
    await openProducts(session, business, setScreen);
    return;
  }
  setScreen({ name: "businesses", businesses: outcome.value, problem: null });
}

async function openProducts(
  session: ShopSession,
  business: BusinessChoice,
  setScreen: Setter
): Promise<void> {
  setScreen({ name: "products", business, products: null, problem: null });
  const outcome = await listProducts(session, business.id);
  if (!outcome.ok) {
    if (outcome.problem.kind === "session-ended") {
      setScreen({ name: "sign-in", notice: ENDED_NOTICE.expired });
      return;
    }
    setScreen({
      name: "products",
      business,
      products: null,
      problem: outcome.problem,
    });
    return;
  }
  setScreen({
    name: "products",
    business,
    products: outcome.value,
    problem: null,
  });
}
