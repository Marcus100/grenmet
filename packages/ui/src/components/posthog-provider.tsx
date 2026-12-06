"use client";

import { usePathname } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  analyticsAllowedOnPath,
  configForOrigin,
  type PublicApp,
  pageSection,
} from "../lib/analytics-policy";
import {
  captureMarkedLink,
  capturePage,
  startAnalytics,
  stopAnalytics,
} from "../lib/analytics-runtime";
import type { ConsentChoice } from "../lib/consent";
import { onConsentChange, readConsent } from "../lib/consent-store";
import { readPublicEnv } from "../lib/public-env";
import { ConsentPrompt } from "./consent-prompt";

export { filterAnalyticsEvent } from "../lib/analytics-runtime";

/**
 * Starts the optional collectors (Google Analytics, PostHog) once the person
 * has accepted, and stops them when the choice is withdrawn. Renders nothing:
 * the question itself is `ConsentPrompt`.
 */
function PublicAnalytics({ app }: { app: PublicApp }) {
  const pathname = usePathname();
  const [preference, setPreference] = useState<ConsentChoice | null>(null);
  useEffect(() => {
    const update = () => {
      const value = readConsent();
      setPreference(value);
      if (value !== "accepted") stopAnalytics();
    };
    update();
    const unsubscribe = onConsentChange(update);
    // A choice also lapses with time while the page stays open.
    const timer = window.setInterval(update, 60_000);
    return () => {
      stopAnalytics();
      unsubscribe();
      window.clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    let active = true;
    const config = configForOrigin(
      app,
      location.origin,
      readPublicEnv("NEXT_PUBLIC_RELEASE")
    );
    if (preference === "accepted" && config)
      startAnalytics(config).then(() => {
        if (!(active && pathname)) return;
        capturePage(pathname, pageSection(pathname));
      });
    return () => {
      active = false;
    };
  }, [app, preference, pathname]);
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link =
        event.target instanceof Element
          ? event.target.closest("a[data-analytics-event]")
          : null;
      if (link instanceof HTMLAnchorElement) captureMarkedLink(link);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return null;
}

/** Collection is limited to an app's public routes; the prompt is not. */
function AnalyticsForRoute({ app }: { app: PublicApp }) {
  const pathname = usePathname();
  return pathname && analyticsAllowedOnPath(app, pathname) ? (
    <PublicAnalytics app={app} />
  ) : null;
}

/**
 * Public apps pass `app`: they get the privacy prompt on every route and the
 * optional collectors on their public routes after Accept. Legacy keys are
 * deliberately ignored; a mount without `app` (staff tools) shows no prompt
 * and never collects browser analytics.
 */
export function PostHogProvider({
  children,
  app,
  privacyHref,
}: {
  children: React.ReactNode;
  app?: PublicApp;
  /** The app's privacy page, linked from the prompt when it has one. */
  privacyHref?: string;
  apiKey?: string;
  apiHost?: string;
}) {
  return (
    <>
      {children}
      {app ? (
        <>
          <Suspense fallback={null}>
            <AnalyticsForRoute app={app} />
          </Suspense>
          <ConsentPrompt privacyHref={privacyHref} />
        </>
      ) : null}
    </>
  );
}
