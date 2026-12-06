// First import: zod must be in jitless mode before any schema parse (no eval).
import "@/lib/zod-jitless";
import { clientErrorMonitor } from "@/lib/client-error-monitor";

// Sentry is not imported here: it loads after the page is usable, and errors
// raised before then are buffered and sent once it has loaded (#2745).
clientErrorMonitor.start();

export { captureClientRouterTransitionStart as onRouterTransitionStart } from "@/lib/client-error-monitor";
