import { readPublicEnv } from "@barrelsgd/ui/lib/public-env";
import {
  scrubSentryEvent,
  scrubSentryTransaction,
  sentryDataCollection,
  sentryIgnoredSpans,
  sentryTraceLifecycle,
} from "@barrelsgd/ui/lib/sentry-privacy";
import { init } from "@sentry/nextjs";

init({
  dsn: readPublicEnv("NEXT_PUBLIC_SENTRY_DSN"),
  environment: readPublicEnv("NEXT_PUBLIC_SENTRY_ENVIRONMENT") ?? "development",
  release: readPublicEnv("NEXT_PUBLIC_RELEASE"),
  tracesSampleRate: 0,
  traceLifecycle: sentryTraceLifecycle,
  dataCollection: sentryDataCollection,
  ignoreSpans: sentryIgnoredSpans,
  beforeSend: scrubSentryEvent,
  beforeSendTransaction: scrubSentryTransaction,
  debug: false,
});
