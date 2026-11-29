"use client";

import { useState } from "react";

type ShareResult = "shared" | "copied" | "cancelled" | "manual";

/**
 * Web Share where the browser offers it, otherwise a copy of the link. The
 * reader cancelling the share sheet is not an error. No third-party script,
 * tracker or request is involved.
 */
async function shareAlertPage(title: string): Promise<ShareResult> {
  const url = window.location.href;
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

export function ShareAlertButton({ title }: { title: string }) {
  const [result, setResult] = useState<ShareResult | null>(null);
  const [address, setAddress] = useState("");

  async function onShare() {
    const outcome = await shareAlertPage(title);
    setResult(outcome);
    if (outcome === "manual") {
      setAddress(window.location.href);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <button
        className="border-gm-border-input text-body-sm text-gm-blue-ink rounded-md border px-3 py-1.5 font-medium"
        onClick={onShare}
        type="button"
      >
        Share this alert
      </button>
      {result === "copied" ? (
        <span className="text-body-sm text-gm-text-secondary" role="status">
          Link copied.
        </span>
      ) : null}
      {result === "manual" ? (
        <label className="text-body-sm flex flex-wrap items-center gap-2">
          <span className="text-gm-text-secondary">Copy this link</span>
          <input
            className="border-gm-border-input rounded-md border px-2 py-1"
            onFocus={(event) => event.currentTarget.select()}
            readOnly
            type="text"
            value={address}
          />
        </label>
      ) : null}
    </div>
  );
}
