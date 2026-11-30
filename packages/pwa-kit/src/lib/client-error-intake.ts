/**
 * Sends the errors a phone app catches to the API's error intake
 * (POST /api/v1/monitoring/public/client-errors). Codes only: the app, an area
 * code, the error's class name, the time and a count. Never a message, a stack,
 * a URL, a scanned value or anything that identifies a person.
 *
 * Repeats of one error are coalesced. A report that cannot be sent (no signal,
 * a server that is not ready) waits in the phone's storage, at most QUEUE_LIMIT
 * reports, and is dropped once it is older than a day.
 */
import { ERROR_REPORT_EVENT } from "./report-error";

export const QUEUE_KEY = "pwa-error-intake.queue";
/** Most reports kept while waiting to send (the oldest go first). */
export const QUEUE_LIMIT = 50;
/** Reports older than this are dropped, never sent. */
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** How long a repeat waits to be coalesced before it is sent. */
const DEFAULT_FLUSH_DELAY_MS = 5000;

const AREA_RULE = /^[a-z][a-z0-9-]{1,39}$/u;
const CLASS_RULE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;
const RELEASE_RULE = /^[A-Za-z0-9._+-]{1,32}$/u;

/** The body the API takes. Nothing else is ever sent. */
export interface ClientErrorBody {
  app: string;
  area: string;
  count: number;
  error_class: string;
  occurred_at: string;
  release?: string;
}

interface QueuedReport extends ClientErrorBody {
  id: string;
}

export interface ErrorIntakeOptions {
  /** The phone app's name, one of the API's known apps. */
  app: string;
  /** Full URL of the intake. Empty means the app is not connected: nothing is listened to. */
  endpoint: string;
  /** Milliseconds a repeat waits to be coalesced. Tests use 0. */
  flushDelayMs?: number;
  /** The clock (ms since epoch). */
  now?: () => number;
  /** Optional build version, sent as `release` when it fits the rules. */
  release?: string;
  /** Where the queue waits. Defaults to localStorage, or memory when that is blocked. */
  storage?: Storage | null;
}

let idCounter = 0;

/** The error's class name, read from `name` (never the message). */
export function errorClassName(error: unknown): string {
  if (typeof error === "object" && error !== null && "name" in error) {
    const { name } = error;
    if (typeof name === "string" && CLASS_RULE.test(name)) {
      return name;
    }
  }
  return "Unknown";
}

function areaOrOther(area: string): string {
  return AREA_RULE.test(area) ? area : "other";
}

function safeStorage(preferred: Storage | null | undefined): Storage | null {
  if (preferred !== undefined) {
    return preferred;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function parseQueue(raw: string | null): QueuedReport[] {
  if (!raw) {
    return [];
  }
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? (value as QueuedReport[]) : [];
  } catch {
    return [];
  }
}

/**
 * Installs the listeners and returns a function that removes them. Does nothing
 * (and returns a no-op) when no endpoint is configured.
 */
export function installErrorIntake(options: ErrorIntakeOptions): () => void {
  if (!options.endpoint) {
    return () => undefined;
  }
  const endpoint = options.endpoint;
  const flushDelay = options.flushDelayMs ?? DEFAULT_FLUSH_DELAY_MS;
  const clock = options.now ?? Date.now;
  // Once a write fails, the queue lives in memory for the rest of the page,
  // so storage and memory never disagree about what is still waiting.
  let storage = safeStorage(options.storage);
  let memoryQueue: QueuedReport[] = [];
  const pending = new Map<string, ClientErrorBody>();
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;
  let disposed = false;

  const readQueue = (): QueuedReport[] => {
    if (storage) {
      try {
        return parseQueue(storage.getItem(QUEUE_KEY));
      } catch {
        storage = null;
      }
    }
    return memoryQueue;
  };

  const writeQueue = (queue: QueuedReport[]): void => {
    if (storage) {
      try {
        storage.setItem(QUEUE_KEY, JSON.stringify(queue));
        return;
      } catch {
        // Storage is full or blocked: move the queue to memory for good.
        storage = null;
      }
    }
    memoryQueue = queue;
  };

  const isFresh = (report: ClientErrorBody): boolean => {
    const at = Date.parse(report.occurred_at);
    return Number.isFinite(at) && clock() - at <= MAX_AGE_MS;
  };

  /** Adds to the queue: a matching waiting report takes the count, the rest are bounded. */
  const enqueue = (report: ClientErrorBody): void => {
    const queue = readQueue().filter(isFresh);
    const same = queue.find(
      (item) =>
        item.area === report.area &&
        item.error_class === report.error_class &&
        item.count < QUEUE_LIMIT
    );
    if (same) {
      same.count = Math.min(QUEUE_LIMIT, same.count + report.count);
    } else {
      idCounter += 1;
      queue.push({ ...report, id: `${clock()}-${idCounter}` });
    }
    writeQueue(queue.slice(-QUEUE_LIMIT));
  };

  const post = async (report: ClientErrorBody): Promise<number> => {
    // Explicit fields only: the queue's internal id is never sent.
    const body: ClientErrorBody = {
      app: report.app,
      area: report.area,
      error_class: report.error_class,
      occurred_at: report.occurred_at,
      count: report.count,
      ...(report.release ? { release: report.release } : {}),
    };
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
      credentials: "omit",
    });
    return response.status;
  };

  /** Sends the queue oldest first. Stops at a network failure or a busy server; drops refused reports. */
  const sendQueue = async (): Promise<void> => {
    if (sending || disposed || navigator.onLine === false) {
      return;
    }
    sending = true;
    try {
      // At most one pass per waiting report: a write that does not stick can never loop.
      for (let pass = 0; pass <= QUEUE_LIMIT; pass++) {
        const next = readQueue().find(isFresh);
        if (!next) {
          writeQueue(readQueue().filter(isFresh));
          return;
        }
        let status: number;
        try {
          status = await post(next);
        } catch {
          // No signal: the report stays queued for the next online event.
          return;
        }
        if (status === 429 || status >= 500) {
          // The server is busy or failing: keep it and try again later.
          return;
        }
        // Re-read after the await: reports queued meanwhile must survive.
        writeQueue(readQueue().filter((item) => item.id !== next.id));
      }
    } finally {
      sending = false;
    }
  };

  const flushPending = (): void => {
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer);
      flushTimer = undefined;
    }
    for (const report of pending.values()) {
      enqueue(report);
    }
    pending.clear();
    void sendQueue();
  };

  const capture = (area: string, error: unknown): void => {
    const cleanArea = areaOrOther(area);
    const errorClass = errorClassName(error);
    const key = `${cleanArea}|${errorClass}`;
    const existing = pending.get(key);
    if (existing && existing.count < QUEUE_LIMIT) {
      existing.count += 1;
    } else {
      if (existing) {
        enqueue(existing);
      }
      pending.set(key, {
        app: options.app,
        area: cleanArea,
        error_class: errorClass,
        occurred_at: new Date(clock()).toISOString(),
        count: 1,
        ...(options.release && RELEASE_RULE.test(options.release)
          ? { release: options.release }
          : {}),
      });
    }
    if (flushTimer === undefined) {
      flushTimer = setTimeout(flushPending, flushDelay);
    }
  };

  const onReport = (event: Event): void => {
    const detail = (event as CustomEvent<{ area?: unknown; name?: unknown }>)
      .detail;
    const area = typeof detail?.area === "string" ? detail.area : "other";
    const name = typeof detail?.name === "string" ? detail.name : "Unknown";
    capture(area, { name });
  };
  const onScriptError = (event: Event): void => {
    capture(
      "uncaught",
      (event as ErrorEvent).error ?? { name: "UncaughtError" }
    );
  };
  const onRejection = (event: Event): void => {
    capture("unhandled", (event as Event & { reason?: unknown }).reason);
  };
  const onHidden = (): void => {
    if (document.visibilityState === "hidden") {
      flushPending();
    }
  };
  const onOnline = (): void => {
    void sendQueue();
  };

  window.addEventListener(ERROR_REPORT_EVENT, onReport);
  window.addEventListener("error", onScriptError);
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onHidden);
  void sendQueue();

  return () => {
    disposed = true;
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer);
    }
    window.removeEventListener(ERROR_REPORT_EVENT, onReport);
    window.removeEventListener("error", onScriptError);
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onHidden);
  };
}
