"use client";

import { useEffect, useRef, useState } from "react";

type ShareResult = "shared" | "copied" | "cancelled" | "manual";

/** How long "Link copied." stays in the live region. */
const COPIED_MESSAGE_MS = 3000;

/**
 * The canonical address of the page: the path only, with no query string or
 * fragment (tracking parameters such as utm_source never leave the page).
 */
function canonicalUrl(path: string): string {
  return new URL(path, window.location.origin).href;
}

/**
 * Web Share where the browser offers it, otherwise a copy of the link. The
 * reader cancelling the share sheet is not an error. No third-party script,
 * tracker or request is involved.
 */
async function shareAlertPage(
  title: string,
  url: string
): Promise<ShareResult> {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        return "cancelled";
      }
      // Any other failure falls through to copying the link.
    }
  }
  if (typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(url);
      return "copied";
    } catch {
      // Clipboard refused (permissions, insecure context): show the address.
    }
  }
  return "manual";
}

function liveMessage(result: ShareResult | null): string {
  if (result === "copied") {
    return "Link copied.";
  }
  if (result === "manual") {
    return "Copy the link below.";
  }
  return "";
}

export function ShareAlertButton({
  path,
  title,
}: {
  /** The alert's own path, for example /alerts/<identifier>. */
  path: string;
  title: string;
}) {
  const [result, setResult] = useState<ShareResult | null>(null);
  const [address, setAddress] = useState("");
  const fieldRef = useRef<HTMLInputElement>(null);

  // "Link copied." is a short confirmation, not a permanent message.
  useEffect(() => {
    if (result !== "copied") {
      return;
    }
    const timer = window.setTimeout(() => setResult(null), COPIED_MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [result]);

  // The manual field appears on a tap, so move focus there.
  useEffect(() => {
    if (result === "manual") {
      fieldRef.current?.focus();
      fieldRef.current?.select();
    }
  }, [result]);

  async function onShare() {
    const url = canonicalUrl(path);
    const outcome = await shareAlertPage(title, url);
    setAddress(url);
    setResult(outcome);
  }

  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <button
        className="border-gm-border-input text-body-sm text-gm-blue-ink inline-flex min-h-11 items-center rounded-md border px-3 py-1.5 font-medium"
        onClick={onShare}
        type="button"
      >
        Share this alert
      </button>
      <span
        aria-live="polite"
        className="text-body-sm text-gm-text-secondary"
        role="status"
      >
        {liveMessage(result)}
      </span>
      {result === "manual" ? (
        <label className="text-body-sm flex flex-wrap items-center gap-2">
          <span className="text-gm-text-secondary">Copy this link</span>
          <input
            className="border-gm-border-input text-gm-heading bg-gm-surface min-h-11 rounded-md border px-2 py-1"
            onFocus={(event) => event.currentTarget.select()}
            readOnly
            ref={fieldRef}
            type="text"
            value={address}
          />
        </label>
      ) : null}
    </div>
  );
}
