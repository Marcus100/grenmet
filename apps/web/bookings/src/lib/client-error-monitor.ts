import { createClientErrorMonitor } from "@barrelsgd/ui/lib/client-error-monitor";
import { readPublicEnv } from "@barrelsgd/ui/lib/public-env";
import {
  scrubSentryEvent,
  scrubSentryTransaction,
  sentryDataCollection,
  sentryIgnoredSpans,
  sentryTraceLifecycle,
} from "@barrelsgd/ui/lib/sentry-privacy";

type SentrySdk = typeof import("@/lib/sentry-browser-sdk");

/**
 * Browser error monitoring for the bookings app, loaded after the page is usable
 * (#2745). Browser code must not import `@sentry/nextjs` or `sentry-browser-sdk` directly: a static
 * import puts the whole SDK back into the first-page JavaScript. Errors raised
 * before the SDK loads are buffered and sent once it has. Server code keeps
 * using `@/lib/report-error`.
 *
 * - `clientErrorMonitor`: started by `instrumentation-client.ts`.
 * - `captureClientException`: `captureException` for browser code.
 * - `captureClientRouterTransitionStart`: the Next.js `onRouterTransitionStart`
 *   hook; a no-op until the SDK has loaded.
 * - `reportClientError`: `reportError` for browser code, with the same rule
 *   as the server's (an expected 4xx is not reported; `area` is the only
 *   context sent).
 */
export const {
  captureClientException,
  captureClientRouterTransitionStart,
  clientErrorMonitor,
  reportClientError,
} = createClientErrorMonitor<SentrySdk>({
  // The only browser import of the SDK, and it must stay a dynamic one.
  load: () => import("@/lib/sentry-browser-sdk"),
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
