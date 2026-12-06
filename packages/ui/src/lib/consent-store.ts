/**
 * Browser side of the Barrels privacy choice (#2703): reads and writes the
 * shared cookie and this site's local key. The rules live in `consent.ts`.
 * Every failure (storage blocked, cookies off) leaves optional collection off.
 */
import { writeBrowserCookie } from "./browser-cookie";
import {
  CONSENT_LOCAL_KEY,
  type ConsentChoice,
  type ConsentRecord,
  consentCookie,
  effectiveConsent,
  resolveConsent,
  serializeLocalConsent,
  signalsDecline,
} from "./consent";

/** Fired on this window after a choice is saved here. */
export const CONSENT_CHANGED_EVENT = "barrels:consent-changed";
/** Fired by `PrivacyChoicesButton`; the prompt reopens on it. */
export const OPEN_PRIVACY_CHOICES_EVENT = "barrels:privacy-choices";

/** True when the browser sends Global Privacy Control or Do Not Track. */
export function browserOptOut(): boolean {
  const nav = navigator as Navigator & {
    globalPrivacyControl?: boolean;
    msDoNotTrack?: string | null;
  };
  return signalsDecline({
    doNotTrack: nav.doNotTrack,
    globalPrivacyControl: nav.globalPrivacyControl,
    msDoNotTrack: nav.msDoNotTrack,
    windowDoNotTrack:
      typeof window === "undefined"
        ? null
        : (window as Window & { doNotTrack?: string | null }).doNotTrack,
  });
}

function readLocal(): string | null {
  try {
    return localStorage.getItem(CONSENT_LOCAL_KEY);
  } catch {
    return null;
  }
}

/** The explicit choice in force, separate from the browser's own signal. */
export function readSavedConsent(now = Date.now()): ConsentChoice | null {
  // Outside a page (server render, node tests) only the local key can exist.
  const page = typeof document !== "undefined";
  return (
    resolveConsent(
      {
        cookies: page ? document.cookie : "",
        hostname: page ? location.hostname : "",
        local: readLocal(),
      },
      now
    )?.choice ?? null
  );
}

/** What collection must obey: a browser signal always reads as Decline. */
export function readConsent(now = Date.now()): ConsentChoice | null {
  return effectiveConsent(readSavedConsent(now), browserOptOut());
}

/**
 * Saves the choice for every Barrels site (cookie) and for this site (local
 * key), then tells this window. Returns the choice now in force. With a
 * browser signal nothing is stored: the signal already decides, and a record
 * written for the person would outlive the signal they can switch off.
 */
export function saveConsent(
  choice: ConsentChoice,
  now = Date.now()
): ConsentChoice {
  if (browserOptOut()) return "declined";
  const record: ConsentRecord = { choice, decidedAt: now };
  try {
    writeBrowserCookie(consentCookie(record, location, now));
  } catch {
    /* Cookies unavailable: the local key still holds the choice. */
  }
  try {
    localStorage.setItem(CONSENT_LOCAL_KEY, serializeLocalConsent(record));
  } catch {
    /* Storage unavailable: the cookie still holds the choice. */
  }
  window.dispatchEvent(new Event(CONSENT_CHANGED_EVENT));
  return record.choice;
}

/**
 * Calls `listener` when the choice may have changed: saved in this window, in
 * another tab (the local key), or on another Barrels site (seen on focus).
 */
export function onConsentChange(listener: () => void): () => void {
  window.addEventListener(CONSENT_CHANGED_EVENT, listener);
  window.addEventListener("storage", listener);
  window.addEventListener("focus", listener);
  return () => {
    window.removeEventListener(CONSENT_CHANGED_EVENT, listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener("focus", listener);
  };
}
