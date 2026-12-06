// The parts of the Sentry SDK the browser uses, in a file of their own so the
// bundler can drop the rest (replay, feedback, tracing helpers) from the
// lazily loaded chunk. Import this file only through the dynamic import in
// `client-error-monitor.ts`: a static import anywhere in browser code puts
// the SDK back into the first-page JavaScript (#2718).
export {
  captureException,
  captureRouterTransitionStart,
  init,
} from "@sentry/nextjs";
