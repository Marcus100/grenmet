/**
 * When the install hint may show. Kept per browser and per app in
 * `localStorage`, under one key per app: whether the app has given the person
 * something yet (a sale, a booking, a scan), how many visits it has had, and
 * how long a "Not now" hides the hint.
 *
 * Nothing personal is stored: a yes or no, two counts and two times.
 *
 * A browser that refuses storage (blocked site data, some private modes) never
 * shows the hint: with nowhere to keep a "Not now", it would come back on
 * every page. Nothing here throws.
 */

/** The first "Not now" hides the hint for this many days. */
export const INSTALL_FIRST_SNOOZE_DAYS = 14;
/** Every later "Not now" hides it for this many days. */
export const INSTALL_REPEAT_SNOOZE_DAYS = 90;
/**
 * How far past the longest snooze a snooze's end may lie before it is taken
 * for the work of a wrong clock. The margin keeps an ordinary correction (a
 * few seconds, a time zone, a day) from clearing a real 90-day "Not now".
 */
export const INSTALL_CLOCK_MARGIN_DAYS = 7;
/** Openings closer together than this are one visit, so a reload is not a new visit. */
export const INSTALL_VISIT_GAP_MINUTES = 30;

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const KEY_PREFIX = "pwa-kit.install.";

interface InstallState {
  /** How many times the person has said "Not now". */
  readonly dismissals: number;
  /** When the last visit was counted. */
  readonly lastVisitAt: number | null;
  /** The hint stays hidden until this time. */
  readonly snoozedUntil: number | null;
  /** The app has given the person something. */
  readonly valued: boolean;
  /** Visits counted so far. */
  readonly visits: number;
}

const FRESH: InstallState = {
  dismissals: 0,
  lastVisitAt: null,
  snoozedUntil: null,
  valued: false,
  visits: 0,
};

/** The `localStorage` key that holds one app's state. */
export function installStateKey(appId: string): string {
  return `${KEY_PREFIX}${appId}`;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : 0;
}

function time(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Stored text as state. Anything unreadable counts as a browser that has seen nothing. */
function parse(text: string | null): InstallState {
  if (text === null) {
    return FRESH;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return FRESH;
  }
  if (typeof raw !== "object" || raw === null) {
    return FRESH;
  }
  const fields = raw as Record<string, unknown>;
  return {
    dismissals: count(fields.dismissals),
    lastVisitAt: time(fields.lastVisitAt),
    snoozedUntil: time(fields.snoozedUntil),
    valued: fields.valued === true,
    visits: count(fields.visits),
  };
}

/** One app's state, or null where this browser refuses storage. */
function read(appId: string): InstallState | null {
  try {
    return parse(globalThis.localStorage.getItem(installStateKey(appId)));
  } catch {
    return null;
  }
}

/** A key outside KEY_PREFIX, so the probe does not wake other tabs' listeners. */
const PROBE_KEY = "pwa-kit.probe";

/**
 * Whether this browser keeps a write as well as a read. One that reads but
 * refuses writes cannot remember a "Not now", so the hint must not show there.
 */
function canWrite(): boolean {
  try {
    globalThis.localStorage.setItem(PROBE_KEY, "1");
    globalThis.localStorage.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** False when the browser would not keep it. */
function save(appId: string, state: InstallState): boolean {
  try {
    globalThis.localStorage.setItem(
      installStateKey(appId),
      JSON.stringify(state)
    );
    return true;
  } catch {
    return false;
  }
}

const listeners = new Set<() => void>();
let watchingOtherTabs = false;

function changed(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** A "Not now" in another tab of this browser reaches this one as a storage event. */
function watchOtherTabs(): void {
  if (watchingOtherTabs || typeof window === "undefined") {
    return;
  }
  watchingOtherTabs = true;
  window.addEventListener("storage", (event) => {
    // A null key means the whole store was cleared.
    if (event.key === null || event.key.startsWith(KEY_PREFIX)) {
      changed();
    }
  });
}

/**
 * Calls back whenever any app's state changes, on this page or in another tab
 * of this browser. Returns the unsubscribe.
 */
export function subscribeInstallState(listener: () => void): () => void {
  watchOtherTabs();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Records that the app has just given the person something: the first sale,
 * the first booking, the first good scan. From then on the hint may show.
 * Safe to call every time; only the first call writes.
 */
export function markInstallValue(appId: string): void {
  const state = read(appId);
  if (state === null || state.valued) {
    return;
  }
  if (save(appId, { ...state, valued: true })) {
    changed();
  }
}

/**
 * Counts one visit, for hints that show from the third visit on. Openings
 * within INSTALL_VISIT_GAP_MINUTES of the last counted one are the same visit.
 */
export function recordInstallVisit(appId: string, now: number): void {
  const state = read(appId);
  if (state === null) {
    return;
  }
  const sinceLast = state.lastVisitAt === null ? null : now - state.lastVisitAt;
  // A clock that went backwards (negative) counts as a new visit, so the
  // count cannot get stuck behind a time in the future.
  if (
    sinceLast !== null &&
    sinceLast >= 0 &&
    sinceLast < INSTALL_VISIT_GAP_MINUTES * MINUTE_MS
  ) {
    return;
  }
  if (save(appId, { ...state, lastVisitAt: now, visits: state.visits + 1 })) {
    changed();
  }
}

/**
 * Records a "Not now": the first hides the hint for INSTALL_FIRST_SNOOZE_DAYS,
 * every later one for INSTALL_REPEAT_SNOOZE_DAYS.
 */
export function dismissInstallHint(appId: string, now: number): void {
  const state = read(appId);
  if (state === null) {
    return;
  }
  const dismissals = state.dismissals + 1;
  const days =
    dismissals === 1 ? INSTALL_FIRST_SNOOZE_DAYS : INSTALL_REPEAT_SNOOZE_DAYS;
  if (
    save(appId, { ...state, dismissals, snoozedUntil: now + days * DAY_MS })
  ) {
    changed();
  }
}

/**
 * Whether a "Not now" is still running. A snooze never has more left than the
 * longest one there is. One that ends later than that plus
 * INSTALL_CLOCK_MARGIN_DAYS was set while the phone's clock was far ahead
 * (since corrected) and counts as over; otherwise one bad clock could hide
 * the hint for years. Inside the margin the snooze is kept, so a small
 * correction backwards just after a "Not now" does not bring the hint back.
 */
function snoozed(state: InstallState, now: number): boolean {
  if (state.snoozedUntil === null) {
    return false;
  }
  const left = state.snoozedUntil - now;
  const longest =
    (INSTALL_REPEAT_SNOOZE_DAYS + INSTALL_CLOCK_MARGIN_DAYS) * DAY_MS;
  return left > 0 && left <= longest;
}

/**
 * Whether the hint may show now: the app has given something (or has had
 * `afterVisits` visits, when that rule is used; 0 means from the very first
 * load) and no "Not now" is still running. Always false where the browser
 * refuses storage.
 */
export function installHintDue(
  appId: string,
  now: number,
  afterVisits?: number
): boolean {
  const state = read(appId);
  if (state === null || !canWrite()) {
    return false;
  }
  const earned =
    state.valued || (afterVisits !== undefined && state.visits >= afterVisits);
  return earned && !snoozed(state, now);
}
