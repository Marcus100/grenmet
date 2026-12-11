/**
 * Cloudflare Access service-token headers for the staging Events site (the
 * Events app sits behind Access). The rule matches scripts/production/smoke.mjs
 * `withAccessToken`: the two headers go only on requests whose origin is exactly
 * https://events.<domain>, never on the API or another host, and nothing is sent
 * when either credential is unset. Pure, so it runs under node:test.
 */
export interface CloudflareAccessCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

/**
 * The options a journey uses to reach the Events site with the Access token. The
 * token is in request headers, which Playwright writes into traces and call logs,
 * so the journey that carries it records no trace, screenshot or video.
 */
export const EVENTS_ACCESS_USE = {
  eventsAccess: true,
  trace: "off",
  screenshot: "off",
  video: "off",
} as const;

/** The headers for `url`, or null when this request must not carry them. */
export function accessHeadersFor(
  url: string,
  domain: string,
  credentials: CloudflareAccessCredentials | undefined
): Record<string, string> | null {
  if (!(credentials?.clientId && credentials.clientSecret)) return null;
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return null;
  }
  if (origin !== `https://events.${domain}`) return null;
  return {
    "CF-Access-Client-Id": credentials.clientId,
    "CF-Access-Client-Secret": credentials.clientSecret,
  };
}
