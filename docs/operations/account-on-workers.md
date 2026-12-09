# Barrels Account on Cloudflare Workers: runbook

**Status:** Built, additive and off; nothing deployed, Docker `web-account` still serves account.barrels.gd  
**Owner:** Barrels Grenada engineering (the owner runs the Cloudflare steps)  
**Last updated:** 2026-12-09  
**Issue:** #2654 (ADR-0073 phase 4), tracked with #2653

`apps/web/account` builds for Workers the same way Events, gmsdash, gms and bookings do. Read
[events-on-workers.md](events-on-workers.md) for the background (DNS cutover
mechanics, Sentry on workerd, known risks). This page lists what differs. The
app is signed-in only and holds personal data (profile, security, deletion).

## Differences

- Workers `account-web` (production) and `account-web-staging`; R2 buckets `account-web-opennext-cache` and `account-web-staging-opennext-cache`.
- One Worker secret: `ACCOUNT_SSO_CLIENT_SECRET` (same value as the API; unset keeps sign-in off, as on Docker).
- **Observability is off** for both Workers (`"observability": { "enabled": false }`). An invitation token travels in `/signin?returnTo=`, and account paths and queries can carry emails and tokens. Do not turn it on, do not add Logpush, and do not run `wrangler tail` against production.
- Session cookie `account_session` is host-only and set by the server exactly as on Docker; the sign-in hand-off (`/auth/start`, `/auth/callback`) and the "Confirm it's you" step-up call the API through `AUTH_API_URL`, now the public API host. The `/api/*` browser proxy (`src/app/api/[...path]`) swaps the session for a bearer token as before.
- API calls go to the public hosts (`api`, `auth`, `bookings`, `events`, `gms` in each environment).
- Headers: the CSP is set per request with a nonce by `src/proxy.ts` (Node middleware; OpenNext marks this experimental, as for Events), and the no-referrer rule for sign-in comes from `next.config.ts`. Compare `curl -sI` with the Docker host on staging before cutover.
- **No visitor address.** Account never forwarded the visitor address to the API (no `TRUSTED_WEB_SECRET`), so there was nothing to port. The difference: calls from a Worker reach the API from Cloudflare addresses instead of the visitor's. The API's per-address limits then see shared addresses for the unauthenticated parts of sign-in. Check on staging; if it matters, forward `X-Visitor-IP` as bookings does (follow-up).
- Workflow: `.github/workflows/deploy-account-workers.yml` (staging when the `staging` branch moves, production on a published `v*` release behind the `production` reviewer, manual run from `staging` or a tag).

## Owner steps

1. GitHub environments `staging` and `production`: secret `CLOUDFLARE_API_TOKEN`, variable `CLOUDFLARE_ACCOUNT_ID` (the Events ones if already set), optional variable `SENTRY_DSN_ACCOUNT`, existing `NEXT_PUBLIC_POSTHOG_KEY`.
2. Create the buckets:
   ```bash
   pnpm --dir apps/web/account exec wrangler r2 bucket create account-web-opennext-cache
   pnpm --dir apps/web/account exec wrangler r2 bucket create account-web-staging-opennext-cache
   ```
3. Secret per Worker (paste when asked):
   ```bash
   cd apps/web/account
   pnpm exec wrangler secret put ACCOUNT_SSO_CLIENT_SECRET --env staging
   pnpm exec wrangler secret put ACCOUNT_SSO_CLIENT_SECRET   # production
   ```
4. Run the workflow for staging, create a Cloudflare Access application for `account.staging.barrels.gd` (replaces Traefik's staging gate), then attach the Custom Domain to `account-web-staging`. Check `/api/health`, sign-in through auth and back, the profile, security page with "Confirm it's you", a passkey add (the origin comes from the host headers), a profile photo upload (6 MB limit in the proxy), and the deletion flow on a throwaway account.
5. Production: Custom Domain `account.barrels.gd` on `account-web` after staging passes, at a quiet hour. Keep Docker `web-account` for one release.

## Rollback

Remove the Custom Domain from the Worker and re-create the DNS record for `account.barrels.gd` pointing at the droplet (proxied, as the other web hosts); Docker `web-account` still answers. Sessions are host-only cookies exchanged for API tokens, so people stay signed in. Older Worker build: `pnpm exec wrangler rollback --env staging` (no `--env` for production).

## Not verified

A real deploy, R2 cache population, sign-in, step-up, passkeys, photo upload and deletion on workerd (all need a member session and the API), the nonce CSP through OpenNext middleware on a signed-in page, the origin gate for Worker calls to the API (see the Events runbook), and rate limits seen by the API.
