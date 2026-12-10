// Pure helper (no server-only import) so it can be unit tested.

/**
 * True when the server runs inside Cloudflare Workers (OpenNext, ADR-0073),
 * where `NEXT_RUNTIME` still says "nodejs". workerd sets `navigator.userAgent`
 * to "Cloudflare-Workers"; Node.js 24 sets it to "Node.js/<major>".
 */
export function isCloudflareWorker(): boolean {
  return (
    typeof navigator !== "undefined" &&
    navigator.userAgent === "Cloudflare-Workers"
  );
}
