// An area label opened with the phone's own camera lands on `/a/<token>` (Pages
// serves the 404 page, which sends the tab to `/`). The token waits in this tab's
// sessionStorage, through sign-in if needed, until Today takes it and starts the
// visit. It is read once and removed; it never goes in the URL or localStorage.

import { labelToken } from "@/lib/label";

const KEY = "janitor.label";

function tabStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Remembers the label in an address such as `/a/<token>`; false when it is not one. */
export function keepLabelFromPath(path: string): boolean {
  const token = path.startsWith("/a/") ? labelToken(path) : null;
  const storage = tabStorage();
  if (token === null || storage === null) {
    return false;
  }
  try {
    storage.setItem(KEY, token);
    return true;
  } catch {
    return false;
  }
}

/** The waiting label, removed as it is read. */
export function takePendingLabel(): string | null {
  const storage = tabStorage();
  try {
    const token = storage?.getItem(KEY) ?? null;
    storage?.removeItem(KEY);
    return token;
  } catch {
    return null;
  }
}

/** Forgets a waiting label (sign-out, session end). */
export function dropPendingLabel(): void {
  try {
    tabStorage()?.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
