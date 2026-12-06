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
  /** The address of the page, to tell it from a script file. Default: `location.href`. */
  pageUrl?: () => string | undefined;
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
/**
 * A failed chunk download is retried on the next error (or a first interaction
 * that has not happened yet), up to this many loads.
 */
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

const SCRIPT_FILE = /\.[cm]?js$/u;

/** Origin and path of an http(s) address, without its query and fragment. */
function originAndPath(address: string | undefined): string | null {
  if (!address) return null;
  try {
    const url = new URL(address);
    return url.protocol === "http:" || url.protocol === "https:"
      ? `${url.origin}${url.pathname}`
      : null;
  } catch {
    return null;
  }
}

const isPosition = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

/**
 * Where the browser says an error was raised, as `file:line:column`, or null
 * when that is not a script file. An inline script's "filename" is the address
 * of the page, which can carry a private token, so only a `.js` file that is
 * not the page itself is kept, and never its query or fragment.
 */
export function scriptPosition(
  event: { colno?: unknown; filename?: unknown; lineno?: unknown },
  pageUrl: string | undefined
): string | null {
  const file =
    typeof event.filename === "string" ? originAndPath(event.filename) : null;
  if (!(file && SCRIPT_FILE.test(file)) || file === originAndPath(pageUrl)) {
    return null;
  }
  if (!isPosition(event.lineno)) return file;
  return isPosition(event.colno)
    ? `${file}:${event.lineno}:${event.colno}`
    : `${file}:${event.lineno}`;
}

/**
 * An error raised with only text (`throw "text"`, or an error event that
 * carries a message and no error object) has no stack, so replayed as a string
 * it would lose the position the browser reported. It is replayed as an
 * `Error` whose stack is that one position instead: the SDK reads the frame
 * from the stack, and the event passes the app's `beforeSend` like any other
 * `Error` (its text is treated as app-written). The text is left out of the
 * stack so a stack parser can never read an address in it as a frame.
 */
function positionedError(text: string, position: string): Error {
  const error = new Error(text);
  error.stack = `Error\n    at ${position}`;
  return error;
}

/** What an `error` event raised: its error object, or its text with a position. */
function earlyError(event: ErrorEvent, pageUrl: string | undefined): unknown {
  const raised: unknown = event.error ?? event.message;
  if (typeof raised !== "string") return raised;
  const position = scriptPosition(event, pageUrl);
  return position ? positionedError(raised, position) : raised;
}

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
  // An interaction seen while the settings were still on their way.
  let interacted = false;

  const send = (loaded: Sdk, { error, hint }: Buffered) => {
    loaded.captureException(error, hint as never);
  };

  const pageUrl = () =>
    options.pageUrl ? options.pageUrl() : globalThis.location?.href;

  const onError = (event: Event) => {
    keep({
      error: earlyError(event as ErrorEvent, pageUrl()),
      hint: ON_ERROR_HINT,
    });
  };
  const onRejection = (event: Event) => {
    const { reason } = event as PromiseRejectionEvent;
    keep({ error: reason, hint: ON_REJECTION_HINT });
  };
  const onInteraction = () => {
    // Before the settings arrive nobody knows whether monitoring is on, so the
    // interaction is remembered and acted on in `arm`.
    if (state === "waiting") interacted = true;
    else load();
  };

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
    // An error or an interaction from before the settings arrived: load now.
    if (buffer.length > 0 || interacted) {
      load();
      return;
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
      for (const name of INTERACTION_EVENTS) {
        target.addEventListener(name, onInteraction, {
          capture: true,
          once: true,
          passive: true,
        });
      }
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
