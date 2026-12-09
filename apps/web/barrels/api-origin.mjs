// Which FastAPI origin a build talks to (#2183). Production only when the build
// is the production branch; every preview, branch and local build calls staging,
// so dev code never posts to production data.
export const PRODUCTION_API_ORIGIN = "https://api.barrels.gd";
export const STAGING_API_ORIGIN = "https://api.staging.barrels.gd";

// Cloudflare Pages sets CF_PAGES_BRANCH; Vercel (still serving while the site
// moves) sets VERCEL_ENV. Unset or anything else means not production.
export function apiOriginFor(env) {
  const production =
    (env.CF_PAGES_BRANCH ?? "").trim() === "main" ||
    (env.VERCEL_ENV ?? "").trim() === "production";
  return production ? PRODUCTION_API_ORIGIN : STAGING_API_ORIGIN;
}

// The CSP in vercel.json names the production API; swap in the build's origin.
export function cspForApi(csp, origin) {
  return csp.replaceAll(PRODUCTION_API_ORIGIN, origin);
}
