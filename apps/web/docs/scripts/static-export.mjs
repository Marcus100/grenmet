// Build-time settings for the static export (output: "export", Cloudflare Pages).
//
// Next.js inlines `NEXT_PUBLIC_*` values into the bundle when it builds, so the
// API address is chosen here, at build time, and not read from the server. Used
// by next.config.ts (imported under Node ESM) and by the tests.

export const PRODUCTION_API_URL = "https://api.barrels.gd";
export const STAGING_API_URL = "https://api.staging.barrels.gd";

const TRAILING_SLASHES = /\/+$/u;

/**
 * The scripts that run here use `import.meta.main`, which Node added in 24.2.
 * On an older Node it is undefined, so `if (import.meta.main)` would skip the
 * whole script without an error. Call this first to fail loudly instead.
 * `hasImportMeta` is `typeof import.meta.main === "boolean"` in the caller.
 */
export function assertNodeRuntime(version, hasImportMeta) {
  const major = Number(String(version).split(".")[0]);
  if (!(major >= 24 && hasImportMeta)) {
    throw new Error(
      `Requires Node.js 24.2 or later (import.meta.main); found ${version}. Pages builds set NODE_VERSION=24.`
    );
  }
}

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
