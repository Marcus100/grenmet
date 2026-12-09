"use client";

import { useEffect, useRef, useState } from "react";
import { BusinessPicker } from "@/components/business-picker";
import { SignInScreen } from "@/components/sign-in-screen";
import { Workspace } from "@/components/workspace";
import { env } from "@/env";
import type { Problem } from "@/lib/problems";
import {
  browserSessionStorage,
  type EndReason,
  VanSession,
} from "@/lib/session";
import { type BusinessChoice, listBusinesses } from "@/lib/van-api";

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
  | { readonly name: "work"; readonly business: BusinessChoice };

const ENDED_NOTICE: Record<EndReason, string> = {
  expired: "Your Salesbus session has ended. Sign in again.",
  dropped: "You were signed out because the connection dropped. Sign in again.",
};

/** True while the device reports no network. A banner, never a blocker. */
function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

/**
 * Salesbus: sign in, pick a business, then work the day's route. Session state
 * lives in this tab only (sessionStorage); nothing is stored in localStorage or
 * IndexedDB (docs/design/salesbus.md).
 */
export function VanApp() {
  // The same placeholder on the server and the first browser paint; the session
  // is read only after mount.
  const [screen, setScreen] = useState<Screen>({ name: "checking" });
  const [session, setSession] = useState<VanSession | null>(null);
  const sessionRef = useRef<VanSession | null>(null);
  const online = useOnline();

  useEffect(() => {
    const origin = env.API_URL;
    if (origin === null) {
      setScreen({ name: "not-connected" });
      return;
    }
    // One session per mount: React runs this effect twice in development, and a
    // second session would refresh the same token at once, which the server
    // treats as a replay and ends (#3047).
    sessionRef.current ??= new VanSession({
      origin,
      storage: browserSessionStorage(),
    });
    const next = sessionRef.current;
    setSession(next);
    const stop = next.onEnded((reason) =>
      setScreen({ name: "sign-in", notice: ENDED_NOTICE[reason] })
    );
    if (next.hasSession()) {
      void openBusinesses(next, setScreen, true);
    } else {
      setScreen({ name: "sign-in", notice: null });
    }
    return stop;
  }, []);

  async function signOut() {
    if (session) {
      await session.signOut();
    }
    setScreen({ name: "sign-in", notice: null });
  }

  const signedIn = screen.name === "businesses" || screen.name === "work";

  return (
    <main className="pwa-screen mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-5 px-5 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] md:max-w-4xl">
      <header className="flex items-center justify-between gap-3">
        <p className="text-lg font-semibold">Salesbus</p>
        {signedIn ? (
          <div className="flex items-center gap-2">
            {screen.name === "work" && session ? (
              <button
                className="text-pwa-accent min-h-11 px-2 font-semibold"
                onClick={() => void openBusinesses(session, setScreen, false)}
                type="button"
              >
                Switch business
              </button>
            ) : null}
            <button
              className="text-pwa-accent min-h-11 px-2 font-semibold"
              onClick={signOut}
              type="button"
            >
              Sign out
            </button>
          </div>
        ) : null}
      </header>

      {online ? null : (
        <p
          className="bg-pwa-surface text-pwa-bad rounded-xl p-4 text-lg font-semibold"
          role="alert"
        >
          No connection. What you have entered stays on the screen; save again
          when the signal is back.
        </p>
      )}

      {screen.name === "checking" ? (
        <p className="text-pwa-muted text-lg" role="status">
          Loading…
        </p>
      ) : null}

      {screen.name === "not-connected" ? (
        <p className="bg-pwa-surface rounded-xl p-4 text-lg" role="status">
          Salesbus is not connected to its service, so it cannot sign you in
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
          onPick={(business) => {
            session.chooseBusiness(business.id);
            setScreen({ name: "work", business });
          }}
          onRetry={() => void openBusinesses(session, setScreen, false)}
          problem={screen.problem}
        />
      ) : null}

      {screen.name === "work" && session ? (
        <Workspace
          business={screen.business}
          key={screen.business.id}
          onSessionEnded={() =>
            setScreen({ name: "sign-in", notice: ENDED_NOTICE.expired })
          }
          session={session}
        />
      ) : null}
    </main>
  );
}

type Setter = (screen: Screen) => void;

/**
 * Loads the businesses. On a fresh load (`resume`) a business chosen earlier in
 * this tab opens straight away. An ended session returns to sign-in.
 */
async function openBusinesses(
  session: VanSession,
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
    setScreen({ name: "work", business });
    return;
  }
  setScreen({ name: "businesses", businesses: outcome.value, problem: null });
}
