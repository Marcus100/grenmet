import type { PasskeyPublic } from "@barrelsgd/api-client";
import { isCloudflareWorker } from "@/lib/runtime";

/** The API's stable codes (403 body `code`) that only a fresh sign-in fixes. */
const FRESH_SIGN_IN_CODES: ReadonlySet<string> = new Set([
  "recent_sign_in_required",
  "two_step_session_required",
]);

/** Passkey changes ignore the emailed-code confirmation (ADR-0082), so a real sign-in is the only fix. */
export function needsFreshSignIn(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (!("status" in error) || error.status !== 403) return false;
  const data: unknown = "data" in error ? error.data : undefined;
  if (typeof data !== "object" || data === null || !("code" in data)) {
    return false;
  }
  return typeof data.code === "string" && FRESH_SIGN_IN_CODES.has(data.code);
}

/** "synced" passkeys can be used on the person's other devices. */
export function passkeyKind(passkey: PasskeyPublic): string {
  return passkey.backup_eligible ? "Synced" : "This device only";
}

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** A date in UTC, so the server and the browser print the same text. */
export function passkeyDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "unknown" : DATE.format(date);
}

/** The account's own origin for `returnTo`, from the request's host headers. */
export function ownOrigin(headers: {
  readonly get: (name: string) => string | null;
}): string | null {
  // On Workers the forwarded headers come straight from the visitor: use the
  // Host Cloudflare routed, and https.
  const trusted = !isCloudflareWorker();
  const host =
    (trusted ? headers.get("x-forwarded-host") : null) ?? headers.get("host");
  if (!host) return null;
  const forwarded = trusted ? headers.get("x-forwarded-proto") : null;
  let proto = host.startsWith("localhost") ? "http" : "https";
  if (forwarded === "http" || forwarded === "https") proto = forwarded;
  return `${proto}://${host}`;
}
