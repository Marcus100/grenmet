/**
 * Loads a browser error-monitoring SDK after the page is usable instead of in
 * the first-page JavaScript, without losing the errors raised before it loads
 * (#2718).
 *
 * This module deliberately does not import Sentry (shared packages never do):
 * the app passes its own `load` (a dynamic `import("@sentry/nextjs")`) and
 * `init`. Until the SDK has loaded, `error` and `unhandledrejection` events
 * and `captureException` calls are kept in a small buffer; once it has loaded
 * and `init` has run, the buffer is sent through the SDK and later calls go
 * straight to it.
 */

/** The slice of the SDK this module calls. */
export interface ErrorMonitorSdk {
  captureException: (error: unknown, hint?: never) => unknown;
}

/** The second argument of the SDK's `captureException`, passed through as is. */
export type CaptureHint = Record<string, unknown>;

export interface DeferredErrorMonitorOptions<Sdk extends ErrorMonitorSdk> {
  /** False when monitoring is off (no DSN): nothing is loaded or sent. */
  enabled: () => boolean;
  /** Initialise the SDK. Runs once, before any buffered error is sent. */
  init: (sdk: Sdk) => void;
  /** Dynamic import of the SDK. Called at most once per attempt. */
  load: () => Promise<Sdk>;
  /** Runs its callback once `enabled` can be answered. Default: at once. */
  ready?: (callback: () => void) => void;
  /** Where the early listeners attach. Default: `window`. */
  target?: EventTarget;
  /** Runs its callback when the page is idle. Default: after `load`, when idle. */
  whenIdle?: (callback: () => void) => void;
}

export interface DeferredErrorMonitor<Sdk extends ErrorMonitorSdk> {
  /** Report an error now if the SDK has loaded, otherwise once it has. */
  captureException: (error: unknown, hint?: CaptureHint) => void;
  /** The initialised SDK, or null while it has not loaded. */
  loaded: () => Sdk | null;
  /** Attach the early listeners and schedule the load. Browser only; idempotent. */
  start: () => void;
}

/** Errors kept while the SDK loads; the first ones are the useful ones. */
export const MAX_BUFFERED_ERRORS = 30;
/** A failed chunk download is retried on the next error, up to this many loads. */
export const MAX_LOAD_ATTEMPTS = 3;

const INTERACTION_EVENTS = ["pointerdown", "keydown", "touchstart"] as const;
const IDLE_TIMEOUT_MS = 4000;
const NO_IDLE_CALLBACK_DELAY_MS = 2000;

// The names Sentry's own global handlers use, so a buffered error is grouped
// and marked unhandled exactly like one caught after the SDK has loaded.
const ON_ERROR_HINT: CaptureHint = {
  mechanism: { handled: false, type: "auto.browser.global_handlers.onerror" },
};
const ON_REJECTION_HINT: CaptureHint = {
  mechanism: {
    handled: false,
    type: "auto.browser.global_handlers.onunhandledrejection",
  },
};

/** After the window `load` event, when the browser is idle (or soon after). */
export function whenPageIdle(callback: () => void): void {
  const schedule = () => {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(() => callback(), {
        timeout: IDLE_TIMEOUT_MS,
      });
    } else {
      window.setTimeout(callback, NO_IDLE_CALLBACK_DELAY_MS);
    }
  };
  if (document.readyState === "complete") {
    schedule();
  } else {
    window.addEventListener("load", schedule, { once: true });
  }
}

type State = "idle" | "waiting" | "armed" | "off";
interface Buffered {
  error: unknown;
  hint?: CaptureHint;
}

export function createDeferredErrorMonitor<Sdk extends ErrorMonitorSdk>(
  options: DeferredErrorMonitorOptions<Sdk>
): DeferredErrorMonitor<Sdk> {
  let state: State = "idle";
  let sdk: Sdk | null = null;
  let loading: Promise<void> | null = null;
  let attempts = 0;
  let buffer: Buffered[] = [];
  let target: EventTarget | null = null;

  const send = (loaded: Sdk, { error, hint }: Buffered) => {
    loaded.captureException(error, hint as never);
  };

  const onError = (event: Event) => {
    const { error, message } = event as ErrorEvent;
    keep({ error: error ?? message, hint: ON_ERROR_HINT });
  };
  const onRejection = (event: Event) => {
    const { reason } = event as PromiseRejectionEvent;
    keep({ error: reason, hint: ON_REJECTION_HINT });
  };
  const onInteraction = () => load();

  function stopListening() {
    target?.removeEventListener("error", onError);
    target?.removeEventListener("unhandledrejection", onRejection);
    for (const name of INTERACTION_EVENTS) {
      target?.removeEventListener(name, onInteraction, true);
    }
  }

  function turnOff() {
    state = "off";
    stopListening();
    buffer = [];
  }

  function keep(entry: Buffered) {
    if (buffer.length < MAX_BUFFERED_ERRORS) buffer.push(entry);
    // An error is the best reason to load now: the visitor may be leaving.
    if (state === "armed") load();
  }

  function load() {
    if (sdk || loading || state !== "armed" || attempts >= MAX_LOAD_ATTEMPTS) {
      return;
    }
    attempts += 1;
    loading = options
      .load()
      .then((loaded) => {
        try {
          options.init(loaded);
        } catch {
          // A second init after a partial first run could create a second
          // client, so a throwing init ends monitoring for this page.
          turnOff();
          return;
        }
        // The SDK's own global handlers are attached now; ours would report twice.
        stopListening();
        sdk = loaded;
        const pending = buffer;
        buffer = [];
        for (const entry of pending) {
          try {
            send(loaded, entry);
          } catch {
            // One error the SDK cannot take must not lose the rest.
          }
        }
      })
      .catch(() => {
        // The download failed. Monitoring must never break the page; the
        // buffer is kept for a retry.
      })
      .finally(() => {
        loading = null;
      });
  }

  function arm() {
    if (!options.enabled()) {
      turnOff();
      return;
    }
    state = "armed";
    if (buffer.length > 0) {
      load();
      return;
    }
    for (const name of INTERACTION_EVENTS) {
      target?.addEventListener(name, onInteraction, {
        capture: true,
        once: true,
        passive: true,
      });
    }
    (options.whenIdle ?? whenPageIdle)(load);
  }

  return {
    start() {
      if (state !== "idle") return;
      const chosen =
        options.target ?? (typeof window === "undefined" ? null : window);
      if (!chosen) return;
      target = chosen;
      state = "waiting";
      target.addEventListener("error", onError);
      target.addEventListener("unhandledrejection", onRejection);
      (options.ready ?? ((callback) => callback()))(arm);
    },
    captureException(error, hint) {
      if (sdk) {
        send(sdk, { error, hint });
        return;
      }
      // Off (no DSN) or never started (server render): nothing to deliver to.
      if (state === "off" || state === "idle") return;
      keep({ error, hint });
    },
    loaded: () => sdk,
  };
}
