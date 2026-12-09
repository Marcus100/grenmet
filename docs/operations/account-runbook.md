# Account runbook

**Status:** Active guide  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-12-09

For `apps/web/account`, a person's Barrels account (profile, security, sessions, apps,
access, rewards, tickets, organisations; ADR-0057). Code context: `apps/web/account/AGENTS.md`.

## What it is

`@barrelsgd/web-account`. It never shows a sign-in form: sign-in stays on
`auth.barrels.gd`. The browser calls `/api/v1/*` on this host, and a proxy
(`src/app/api/[...path]/route.ts`) turns the host-only `account_session` cookie into a
bearer token and forwards to FastAPI.

## Where it runs

DigitalOcean stack: production `account.barrels.gd`, staging `account.staging.barrels.gd`,
local port 3018. Service `web-account`.

## Health check

| Check | Answer |
| --- | --- |
| `GET https://account.barrels.gd/api/health` | `{"service":"web-account","status":"ok"}` |
| `GET https://api.barrels.gd/api/v1/utils/ready/` | `{"status":"ready"}` |
| Open `https://account.barrels.gd/` signed out | Redirects to sign-in on auth |

Table: [ports](../ports.md#served-by-the-digitalocean-stack-traefik).

## Common failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| `/auth/callback` answers 503 | `ACCOUNT_SSO_CLIENT_SECRET` empty or not equal to the API's | The owner sets the same value for both, then redeploys with the owner's go |
| Sign-in loop | Missing or wrong `AUTH_APP_URL`, or the account host not allowed on auth | See the [auth runbook](auth-runbook.md) |
| A save or upload answers 403 | The proxy refuses writes whose `Origin` is not this host; or a privileged-MFA gate (`mfa_enrolment_required`) applies | Use the real host; enrol a second step |
| Photo upload fails | Body over the 6 MB proxy cap | Use a smaller image |
| A profile photo shows an old picture | Browser cache; the page adds `v=<version>` | Reload; check the API's photo route |
| Every page asks to sign in | `src/proxy.ts` is closed by default and needs the cookie | Sign in again; check cookie `account_session` in DevTools |

## Roll back

Application rollback is a redeploy of the previous release's images, by digest, through
the **Deploy** workflow; follow [release runbook, rollback and redeploy](release-runbook.md#rollback--redeploy).
It never undoes database migrations (see the same section). Tell the owner before and after:
production deploys need the owner's go. For an incident, start with the
[incident runbook](incident-runbook.md).
