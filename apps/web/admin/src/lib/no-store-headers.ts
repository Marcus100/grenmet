/**
 * Invoice pages show money and personal data: never store them in a cache, and
 * (because the browser's back/forward cache is a cache) keep them out of it.
 */
export function noStoreHeaderRules() {
  return [
    {
      source: "/invoices/:path*",
      headers: [{ key: "Cache-Control", value: "no-store" }],
    },
  ];
}
