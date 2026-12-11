# GMS weather site on Cloudflare Workers: runbook

**Status:** Built, additive and off; nothing deployed, Docker `web-gms` still serves weather.barrels.gd  
**Owner:** Barrels Grenada engineering (the owner runs the Cloudflare steps)  
**Last updated:** 2026-12-09  
**Issue:** #2653 (ADR-0073 phase 3)

`apps/web/gms` builds for Workers the same way Events and gmsdash do. Read
[events-on-workers.md](events-on-workers.md) for the background (DNS cutover
mechanics, Sentry on workerd, known risks) and
the gmsdash Workers page (still in review) for the shortest form of the
steps. This page lists what differs for the public weather site. It has no
sign-in, so there is no SSO secret.

## Differences

- Workers `gms-web` (production) and `gms-web-staging`; R2 buckets `gms-web-opennext-cache` and `gms-web-staging-opennext-cache`.
- One Worker secret: `TRUSTED_WEB_SECRET` (same value as the API) so rate limits key on the visitor. On Workers the visitor address is `CF-Connecting-IP` (`src/lib/visitor-headers.ts`, Workers only, as in Events).
- Server addresses are public hosts, not the Docker network: `AUTH_API_URL` and `CAP_API_URL` are `https://api.barrels.gd` (or staging); `CMS_API_URL` is `https://cms.barrels.gd` in production (Payload CMS stays on Docker, ADR-0073).
- **Staging CMS:** `cms.staging.barrels.gd` is behind basic auth, which a Worker cannot pass, so the staging Worker sets no `CMS_API_URL` and CMS content shows its "unavailable" state. Owner decision before staging checks of CMS pages: allow the Worker through (a Cloudflare Access service token or a path exception for `/api/public/*`) or accept it.
- **Images:** the Workers build sets `images.unoptimized` (`BARRELS_WORKERS_BUILD=1`, set by `scripts/build-for-workers.mjs`), so no Images binding and no cost; CMS thumbnails load at their stored size. Docker keeps the optimiser. If page weight matters, add an Images binding later (billed per transformation).
- **Headers:** the Report-Only CSP, the storm-mode `Cache-Control` for `/alerts/*` and the preview `no-store` come from `next.config.ts`, so they do not depend on Traefik (checked locally). Compare `curl -sI` with the Docker host on staging before cutover.
- **Storm mode:** alert pages are meant to be cached by the CDN. Confirm on staging that `/alerts/*` shows `cf-cache-status` as expected before the production cutover.
- Workflow: `.github/workflows/deploy-gms-workers.yml` (staging when the `staging` branch moves, production on a published `v*` release behind the `production` reviewer, manual run from `staging` or a tag). It does nothing useful until the Cloudflare environment secrets exist.

## Owner steps

1. GitHub environments `staging` and `production`: secret `CLOUDFLARE_API_TOKEN`, variable `CLOUDFLARE_ACCOUNT_ID` (the Events ones if already set), optional variable `SENTRY_DSN_GMS`, existing `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `NEXT_PUBLIC_POSTHOG_KEY`.
2. Create the buckets:
   ```bash
   pnpm --dir apps/web/gms exec wrangler r2 bucket create gms-web-opennext-cache
   pnpm --dir apps/web/gms exec wrangler r2 bucket create gms-web-staging-opennext-cache
   ```
3. Secret per Worker (paste when asked):
   ```bash
   cd apps/web/gms
   pnpm exec wrangler secret put TRUSTED_WEB_SECRET --env staging
   pnpm exec wrangler secret put TRUSTED_WEB_SECRET   # production
   ```
4. Run the workflow for staging, then a Cloudflare Access application for `weather.staging.barrels.gd` (replaces Traefik's basic-auth), then the Custom Domain on `gms-web-staging`. Check `/api/health`, home, an alert page, a forecast page, search, the data-request form (Turnstile) and `/runtime-env.js`.
5. Production: first run the workflow for production from an eligible `v*` tag (a published release, behind the `production` reviewer) and wait for it to succeed, so `gms-web` has an application deployment. Only then attach the Custom Domain `weather.barrels.gd` to `gms-web`, after staging passes, at a quiet hour. Keep Docker `web-gms` for one release.

## Rollback

Remove the Custom Domain from the Worker and re-create the DNS record for `weather.barrels.gd` pointing at the droplet (proxied, as the other web hosts); Docker `web-gms` still answers. Older Worker build: `pnpm exec wrangler rollback --env staging` (no `--env` for production).

## Not verified

A real deploy, R2 cache population, the origin gate for Worker calls to the API (see the Events runbook), live CMS and API data on workerd (the local run had no CMS or API), storm-mode caching at the edge, Turnstile and data-request submission.
