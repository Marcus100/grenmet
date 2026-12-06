import {
  type CaptureHint,
  createDeferredErrorMonitor,
} from "@barrelsgd/ui/lib/deferred-error-monitor";
import { onPublicEnv, readPublicEnv } from "@barrelsgd/ui/lib/public-env";
import {
  scrubSentryEvent,
  scrubSentryTransaction,
  sentryDataCollection,
  sentryIgnoredSpans,
  sentryTraceLifecycle,
} from "@barrelsgd/ui/lib/sentry-privacy";

type SentrySdk = typeof import("@/lib/sentry-browser-sdk");

/**
 * Browser error monitoring for the auth app, loaded after the page is usable
 * (#2718). Browser code must not import `@sentry/nextjs` or `sentry-browser-sdk` directly: a static
 * import puts the whole SDK back into the first-page JavaScript. Errors raised
 * before the SDK loads are buffered and sent once it has. Server code keeps
 * using `@/lib/report-error`.
 */
export const clientErrorMonitor = createDeferredErrorMonitor<SentrySdk>({
  // The only browser import of the SDK, and it must stay a dynamic one.
  load: () => import("@/lib/sentry-browser-sdk"),
  // Waits for /runtime-env.js: instrumentation-client runs before it.
  ready: onPublicEnv,
  enabled: () => Boolean(readPublicEnv("NEXT_PUBLIC_SENTRY_DSN")),
  init: (sdk) => {
    sdk.init({
      dsn: readPublicEnv("NEXT_PUBLIC_SENTRY_DSN"),
      environment:
        readPublicEnv("NEXT_PUBLIC_SENTRY_ENVIRONMENT") ?? "development",
      release: readPublicEnv("NEXT_PUBLIC_RELEASE"),
      tracesSampleRate: 0,
      traceLifecycle: sentryTraceLifecycle,
      dataCollection: sentryDataCollection,
      ignoreSpans: sentryIgnoredSpans,
      beforeSend: scrubSentryEvent,
      beforeSendTransaction: scrubSentryTransaction,
      debug: false,
    });
  },
});

/** `captureException` for browser code: sent now, or once the SDK has loaded. */
export function captureClientException(
  error: unknown,
  hint?: CaptureHint
): void {
  clientErrorMonitor.captureException(error, hint);
}

/** Next.js `onRouterTransitionStart` hook; a no-op until the SDK has loaded. */
export function captureClientRouterTransitionStart(
  href: string,
  navigationType: string
): void {
  clientErrorMonitor
    .loaded()
    ?.captureRouterTransitionStart(href, navigationType);
}
