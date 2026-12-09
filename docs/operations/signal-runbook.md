# Signal runbook

**Status:** Active guide  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-12-09

For `apps/web/signal`, Grenada Signal, the free news and entertainment publication.
Code context: `apps/web/signal/AGENTS.md`.

## What it is

`@barrelsgd/web-signal`: repository MDX compiled by Content Collections (no database, no
CMS yet), a newsletter sign-up that proxies to FastAPI, optional Barrels sign-in, and
consent-gated PostHog analytics.

## Where it runs

DigitalOcean stack: production `signal.barrels.gd`, staging `signal.staging.barrels.gd`,
local port 3004. Service `web-signal`.

## Health check

| Check | Answer |
| --- | --- |
| `GET https://signal.barrels.gd/api/health` | `{"service":"web-signal","status":"ok"}` |
| Open `/` | The dated Daily Signal front page |
| `/about#newsletter` | The sign-up form renders |

## Common failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| Sign-up says "Too many attempts" | FastAPI rate limit (429) | Wait a minute |
| Sign-up says "Verification failed" | Turnstile token missing or invalid (400) | Reload and retry; check the Turnstile keys |
| Confirmation link goes to "invalid" | The link redirects to `/subscribe/status?result=invalid` | Request a new link |
| Account button does nothing | `SIGNAL_SSO_CLIENT_SECRET` empty (sign-in is off by design) or different from the API's | The owner sets the same value on both, with the owner's go |
| Build or tests fail on missing content module | Content Collections must build first | `content-collections build` (the `build` and `test` scripts do it) |
| Search returns nothing | Search is browser-local; it needs JavaScript | Expected without scripts |

## Roll back

Application rollback is a redeploy of the previous release's images, by digest, through
the **Deploy** workflow; follow [release runbook, rollback and redeploy](release-runbook.md#rollback--redeploy).
It never undoes database migrations (see the same section). Tell the owner before and after:
production deploys need the owner's go. For an incident, start with the
[incident runbook](incident-runbook.md).

Content is in the repository, so reverting the content commit and shipping the next release
also restores it.
