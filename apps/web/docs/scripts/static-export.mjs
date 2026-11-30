// Build-time settings for the static export (output: "export", Cloudflare Pages).
//
// Next.js inlines `NEXT_PUBLIC_*` values into the bundle when it builds, so the
// API address is chosen here, at build time, and not read from the server. Used
// by next.config.ts (imported under Node ESM) and by the tests.

export const PRODUCTION_API_URL = "https://api.barrels.gd";
export const STAGING_API_URL = "https://api.staging.barrels.gd";

const TRAILING_SLASHES = /\/+$/u;

/**
 * The FastAPI origin the browser calls, chosen when the site is built.
 *
 * - `NEXT_PUBLIC_API_URL` when it is set (local development points it at
 *   http://localhost:8000).
 * - Otherwise production when Cloudflare Pages builds its production branch
 *   (`CF_PAGES_BRANCH=main`), and the staging API for every other build
 *   (preview deployments and local builds).
 */
export function apiBaseUrl(env) {
  const explicit = env.NEXT_PUBLIC_API_URL?.trim();
  if (explicit) {
    return explicit.replace(TRAILING_SLASHES, "");
  }
  return env.CF_PAGES_BRANCH === "main" ? PRODUCTION_API_URL : STAGING_API_URL;
}
