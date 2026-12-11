# GAA Admin on Cloudflare Workers: runbook

**Status:** Built, additive and off; no deploy workflow on `dev`, so nothing deploys it from CI; Docker `web-gaa-admin` serves gms.barrels.gd until the owner cuts over  
**Owner:** Barrels Grenada engineering (the owner runs the Cloudflare steps)  
**Last updated:** 2026-12-11  
**Issue:** #2653 (ADR-0073 phase 3)

`apps/web/gaa-admin` (the GMS/GAA staff portal) builds for Workers the same way
gmsdash does. Read [gmsdash-on-workers.md](gmsdash-on-workers.md) and
[events-on-workers.md](events-on-workers.md) for the background (DNS cutover
mechanics, Sentry on workerd, known risks); this page lists what differs.

## Differences from gmsdash

- Workers `gaa-admin-web` (production) and `gaa-admin-web-staging`; R2 buckets `gaa-admin-web-opennext-cache` and `gaa-admin-web-staging-opennext-cache`.
- Three Worker secrets: `GAA_ADMIN_SSO_CLIENT_SECRET` (same value as the API; unset keeps sign-in off), `RESEND_API_KEY` (the typed env requires a non-empty value at build time and run time; the app does not send mail itself, so `build:cf` builds with the placeholder `build-only-placeholder`, as the Dockerfile does, and the Worker secret is set with `wrangler secret put` only; never export the real key in the shell) and `TRUSTED_WEB_SECRET` (same value as the API; lets the Worker send the visitor address on the sign-in hand-off).
- Vars in `wrangler.jsonc`: `AUTH_API_URL`, `AUTH_API_V1_STR`, `AUTH_APP_URL`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT`, `VISITOR_IP_PROXY_HOPS`. Not set, so the code defaults apply: `CAP_DESK_CUTOVER=false` (the portal keeps its own CAP pages), no `JANITOR_APP_URL` (QR labels encode the bare area code). Set them in `wrangler.jsonc` before cutover if production uses them (`docs/env.md`, gaa-admin).
- Visitor address: on Workers `@barrelsgd/auth` takes `CF-Connecting-IP` (read on Workers only, never on Node.js) and sends it as `X-Visitor-IP` with `X-Visitor-Secret` (`TRUSTED_WEB_SECRET`), so one visitor cannot use up the API's sign-in hand-off limit for everyone behind Cloudflare. Set the secret before cutover. The `/api/*` proxy forwards no visitor address (as on Docker); staff calls are rate-limited by the API on the signed-in user.
- Observability: `wrangler.jsonc` has `observability` on, as gmsdash does. Account and bookings turn it off because tokens travel in their URLs and Workers observability logs request URLs. This app follows gmsdash (on) only if the pre-cutover check below finds no personal data in logs; otherwise set `"observability": { "enabled": false }` for both environments, as account does.
- Security headers: HSTS, nosniff, X-Frame-Options and Referrer-Policy come from `next.config.ts` (pages) and `public/_headers` (static files, which the platform serves before the Worker runs); a test keeps both equal to `baselineSecurityHeaders()`. The Report-Only CSP is sent by the app. Check with the commands in the Events runbook (item 2 and 3 of its cutover checklist) before cutover.
- The MapLibre worker (`public/maplibre-gl-worker.mjs`) is copied by `build-for-workers.mjs` before `next build`, as `pnpm build` does.
- The staging gate (Traefik basic-auth today) does not apply: create a Cloudflare Access application for `gms.staging.barrels.gd` before attaching the domain.
- Deploy workflow: not added in this change. Until it exists, deploy by hand from `apps/web/gaa-admin` with `pnpm exec opennextjs-cloudflare deploy -- --env staging` after `pnpm run build:cf` (it sets the build placeholder itself), or ask for the workflow (copy of `deploy-gmsdash-workers.yml`; owner-merge).

## Owner steps

1. In the GitHub environments `staging` and `production`: secret `CLOUDFLARE_API_TOKEN` and variable `CLOUDFLARE_ACCOUNT_ID` (the Events ones are fine).
2. Create the buckets:
   ```bash
   pnpm --dir apps/web/gaa-admin exec wrangler r2 bucket create gaa-admin-web-opennext-cache
   pnpm --dir apps/web/gaa-admin exec wrangler r2 bucket create gaa-admin-web-staging-opennext-cache
   ```
3. Set the secrets per Worker (paste when asked; `TRUSTED_WEB_SECRET` and `GAA_ADMIN_SSO_CLIENT_SECRET` are the same values as the API's):
   ```bash
   cd apps/web/gaa-admin
   pnpm exec wrangler secret put GAA_ADMIN_SSO_CLIENT_SECRET --env staging
   pnpm exec wrangler secret put RESEND_API_KEY --env staging
   pnpm exec wrangler secret put TRUSTED_WEB_SECRET --env staging
   pnpm exec wrangler secret put GAA_ADMIN_SSO_CLIENT_SECRET   # production
   pnpm exec wrangler secret put RESEND_API_KEY                # production
   pnpm exec wrangler secret put TRUSTED_WEB_SECRET            # production
   ```
4. Pre-cutover check, on staging: open the Workers logs (dashboard, Worker, Logs) after visiting the roster, leave and HR pages, and confirm no personal data (names, staff or employee ids, HR or roster details) appears in request URLs, query strings or logged messages. If any does, turn observability off (see Differences) before attaching the production domain.
5. Deploy staging, create the Access application for `gms.staging.barrels.gd`, then add the Custom Domain to `gaa-admin-web-staging` (Cloudflare replaces the DNS record; Docker stops receiving traffic). Check `/api/health`, `/signin`, signing in, the dashboard, a CAP page, the roster, a map page (parishes drawn) and `/runtime-env.js`.
6. Production: first get the production bundle onto `gaa-admin-web` (`wrangler secret put` can create an empty placeholder Worker), then attach the Custom Domain `gms.barrels.gd`. Keep Docker `web-gaa-admin` for one release.

## Rollback

Remove the Custom Domain from the Worker and re-create the DNS record for the host pointing at the droplet (proxied); the Docker service still answers. Sessions are host-only cookies exchanged for API tokens, so staff stay signed in. Older Worker build: `pnpm exec wrangler rollback --env staging` (no `--env` for production).

## Not verified

**Known blocker before any deploy (also hits gmsdash, checked 2026-12-10):** `build:cf` succeeds and `preview:cf` serves static files (with the baseline headers) and the proxy's sign-in redirect, but route handlers and pages (`/api/health`, `/runtime-env.js`) answer 500 with `Dynamic require of "/.next/server/functions-config-manifest.json" is not supported`. Next 16.5's `getMiddlewareConfig` requires that file when an app has a Node `proxy.ts`, and OpenNext 1.20.18 does not inline it. Fix in `build-for-workers.mjs` or by an OpenNext/Next update (follow-up on #2653) before staging.

Real deploy, R2 cache population, Worker bundle size against the plan limit (this is the largest app), the PDF and print routes, MapLibre and FullCalendar on workerd, signed-in pages (needs a staff session), the origin gate for Worker calls to the API, and HSTS on the Worker host.

## Secret distinctness and the Worker flag (#3329)

- The deploy check that `TRUSTED_WEB_SECRET` differs from `SECRET_KEY` and every `*_SSO_CLIENT_SECRET` (`render-env.py`) never sees a Worker's own secrets: `wrangler secret put` values are write-only and are not in GitHub. So the check is done by hand when setting them: take `TRUSTED_WEB_SECRET` from the same rendered environment value the API uses (never from `SECRET_KEY` or an SSO secret), and give this app's `*_SSO_CLIENT_SECRET` its own value from that environment. A Worker secret must never be copied from another secret. A workflow step cannot compare them without moving the secrets into GitHub, so it is not added.
- `wrangler.jsonc` sets `BARRELS_RUNTIME=workers` (production and staging). `isCloudflareWorker()` is true when either that flag or workerd's `navigator.userAgent` says Worker, so a compatibility flag that removed `navigator` cannot make the Worker trust forwarded visitor headers. Keep the variable when editing `vars`; `packages/auth` has a test that every Worker sets it.
