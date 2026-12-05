/**
 * Chrome's install prompt (Android and desktop), held until the hint is ready
 * for it. Chrome fires `beforeinstallprompt` once, soon after the page loads,
 * which is long before the hint is allowed to show. So the event is caught
 * from the moment this file is first imported and kept here.
 *
 * The event works once: `takeInstallPrompt` hands it over and forgets it, so
 * there is never a button left behind that does nothing.
 */

/** Chrome's install event; not in the standard DOM types. */
export interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>;
  readonly userChoice?: Promise<{
    readonly outcome: "accepted" | "dismissed";
  }>;
}

let held: InstallPromptEvent | null = null;
let watching = false;
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) {
    listener();
  }
}

function isInstallPrompt(event: Event): event is InstallPromptEvent {
  return typeof (event as { prompt?: unknown }).prompt === "function";
}

/** Starts listening for the browser's install prompt. Only the first call does anything. */
export function watchInstallPrompt(): void {
  if (watching || typeof window === "undefined") {
    return;
  }
  watching = true;
  window.addEventListener("beforeinstallprompt", (event) => {
    if (!isInstallPrompt(event)) {
      return;
    }
    // Stops the browser's own banner, so the app asks only after it has been useful.
    event.preventDefault();
    held = event;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    held = null;
    changed();
  });
}

/** Whether a prompt is waiting to be used. */
export function hasInstallPrompt(): boolean {
  return held !== null;
}

/** Hands over the waiting prompt, once. Null when there is none. */
export function takeInstallPrompt(): InstallPromptEvent | null {
  const event = held;
  if (event !== null) {
    held = null;
    changed();
  }
  return event;
}

/** Calls back when a prompt arrives or is used. Returns the unsubscribe. */
export function subscribeInstallPrompt(listener: () => void): () => void {
  watchInstallPrompt();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// The prompt can fire before any hint is on screen: listen from first import.
watchInstallPrompt();
