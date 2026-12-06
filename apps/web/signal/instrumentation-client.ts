// First import: zod must be in jitless mode before any schema parse (no eval).
import "@/lib/zod-jitless";
import {
  scrubSentryEvent,
  scrubSentryTransaction,
  sentryDataCollection,
  sentryIgnoredSpans,
  sentryTraceLifecycle,
} from "@barrelsgd/ui/lib/sentry-privacy";
import { init } from "@sentry/nextjs";

// Build-time values: the DSN and environment are inlined into the bundle.
init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "development",
  release: process.env.NEXT_PUBLIC_RELEASE,
  tracesSampleRate: 0,
  traceLifecycle: sentryTraceLifecycle,
  dataCollection: sentryDataCollection,
  ignoreSpans: sentryIgnoredSpans,
  beforeSend: scrubSentryEvent,
  beforeSendTransaction: scrubSentryTransaction,
  debug: false,
  ignoreErrors: ["ResizeObserver loop limit exceeded"],
});

export { captureRouterTransitionStart as onRouterTransitionStart } from "@sentry/nextjs";
