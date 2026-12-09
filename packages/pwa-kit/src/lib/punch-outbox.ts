/**
 * Offline outbox for clock-in punches (ADR-0079 decision 2, ADR-0040).
 *
 * A punch is written to the outbox first, then sent. Each punch carries an
 * idempotency key, the phone's own time and the location accuracy; the server
 * adds its receipt time and stays authoritative. The outbox replays on the
 * window `online` event (Background Sync is Chromium-only), one flush at a
 * time, and removes a punch only once the server has answered for it, so a
 * punch is sent exactly once from this phone's point of view. The key lets the
 * server drop the rare repeat (a reply lost on a bad connection).
 *
 * Storage and the network call are injected: this package holds no API client.
 */

export interface QueuedPunch {
  /** Location accuracy in metres, or null when no fix was given. */
  accuracyMeters: number | null;
  /** The phone's clock when the button was pressed, ISO 8601. */
  deviceTime: string;
  /** Idempotency key: the same key always means the same punch. */
  key: string;
  /** A short code from the server for a rejected punch. Never personal. */
  rejectCode?: string;
  /** "pending" waits for a connection; "rejected" was refused for good. */
  status: "pending" | "rejected";
  /** The clock point's token, read from its tag or code. */
  token: string;
}

/**
 * What the server said about one punch.
 * - `sent`: accepted (now waiting for supervisor approval).
 * - `duplicate`: the server already has this key; treated as sent.
 * - `rejected`: refused for good (bad token, no shift); kept, not retried.
 * - `retry`: could not decide now (offline, server error); kept and retried.
 */
export type SendResult =
  | { outcome: "sent" }
  | { outcome: "duplicate" }
  | { outcome: "rejected"; code: string }
  | { outcome: "retry" };

export interface OutboxStore {
  load: () => QueuedPunch[];
  save: (punches: QueuedPunch[]) => void;
}

export interface PunchInput {
  accuracyMeters: number | null;
  token: string;
}

export interface PunchOutboxOptions {
  isOnline?: () => boolean;
  newKey?: () => string;
  now?: () => Date;
  send: (punch: QueuedPunch) => Promise<SendResult>;
  store: OutboxStore;
}

export interface PunchOutbox {
  /** Removes a rejected punch the person has read. */
  dismiss: (key: string) => void;
  /** Writes the punch, then tries to send it when online. */
  enqueue: (input: PunchInput) => Promise<QueuedPunch>;
  /** Sends every pending punch in order. Concurrent calls share one run. */
  flush: () => Promise<void>;
  list: () => QueuedPunch[];
  /** Replays on the `online` event. Returns the stop function. */
  start: (
    target?: Pick<Window, "addEventListener" | "removeEventListener">
  ) => () => void;
  subscribe: (listener: () => void) => () => void;
}

export function localStorageOutboxStore(
  storageKey: string,
  storage: Pick<Storage, "getItem" | "setItem"> | null = safeLocalStorage()
): OutboxStore {
  return {
    load() {
      if (!storage) {
        return [];
      }
      try {
        const raw = storage.getItem(storageKey);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter(isQueuedPunch) : [];
      } catch {
        return [];
      }
    },
    save(punches) {
      try {
        storage?.setItem(storageKey, JSON.stringify(punches));
      } catch {
        // A phone that refuses storage keeps the punch in memory only.
      }
    },
  };
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function isQueuedPunch(value: unknown): value is QueuedPunch {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    typeof v.key === "string" &&
    typeof v.token === "string" &&
    typeof v.deviceTime === "string" &&
    (v.accuracyMeters === null || typeof v.accuracyMeters === "number") &&
    (v.status === "pending" || v.status === "rejected")
  );
}

export function createPunchOutbox(options: PunchOutboxOptions): PunchOutbox {
  const now = options.now ?? (() => new Date());
  const newKey = options.newKey ?? (() => crypto.randomUUID());
  const isOnline = options.isOnline ?? (() => navigator.onLine);
  const listeners = new Set<() => void>();
  let punches = options.store.load();
  let running: Promise<void> | null = null;

  function commit(next: QueuedPunch[]): void {
    punches = next;
    options.store.save(punches);
    for (const listener of listeners) {
      listener();
    }
  }

  async function run(): Promise<void> {
    for (const queued of punches.filter((p) => p.status === "pending")) {
      if (!isOnline()) {
        return;
      }
      let result: SendResult;
      try {
        result = await options.send(queued);
      } catch {
        return;
      }
      if (result.outcome === "retry") {
        return;
      }
      if (result.outcome === "rejected") {
        commit(
          punches.map((p) =>
            p.key === queued.key
              ? { ...p, status: "rejected", rejectCode: result.code }
              : p
          )
        );
      } else {
        commit(punches.filter((p) => p.key !== queued.key));
      }
    }
  }

  function flush(): Promise<void> {
    if (!running) {
      running = run().finally(() => {
        running = null;
      });
    }
    return running;
  }

  return {
    async enqueue(input) {
      const punch: QueuedPunch = {
        key: newKey(),
        token: input.token,
        deviceTime: now().toISOString(),
        accuracyMeters: input.accuracyMeters,
        status: "pending",
      };
      commit([...punches, punch]);
      if (isOnline()) {
        await flush();
      }
      return punch;
    },
    flush,
    list: () => punches,
    dismiss(key) {
      commit(
        punches.filter((p) => !(p.key === key && p.status === "rejected"))
      );
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start(target = window) {
      const onOnline = () => {
        void flush();
      };
      target.addEventListener("online", onOnline);
      if (isOnline()) {
        void flush();
      }
      return () => target.removeEventListener("online", onOnline);
    },
  };
}
