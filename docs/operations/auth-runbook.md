# Auth (Barrels ID) runbook

**Status:** Active guide  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-12-09

What it is, where it runs, how to check it and roll it back for `apps/web/auth`, the
sign-in hub every other Barrels app redirects to (ADR-0017). Code context:
`apps/web/auth/AGENTS.md`. Ports and hosts: [ports](../ports.md).

## What it is

`@barrelsgd/web-auth`, the only place a person signs in or creates an account (emailed
six-digit code, Google, or password). It holds no domain logic: it calls FastAPI under
`/api/v1/auth/`. Other apps get their own session through `/continue`. FastAPI also calls
its `POST /api/email/render` endpoint to render email templates.

## Where it runs

DigitalOcean stack behind Traefik and Cloudflare: production `auth.barrels.gd`, staging
`auth.staging.barrels.gd`, local port 3000. Service `web-auth` in the Compose files.

## Health check

| Check | Answer |
| --- | --- |
| `GET https://auth.barrels.gd/api/health` | `{"status":"ok","service":"web-auth"}` (the deploy requires it) |
| `GET https://api.barrels.gd/api/v1/utils/ready/` | `{"status":"ready"}`; auth cannot sign anyone in while this fails |
| Open `https://auth.barrels.gd/` | The "Sign in or create an account" screen |

Use the staging host first when you are unsure. Health table: [ports](../ports.md#served-by-the-digitalocean-stack-traefik),
liveness and readiness rules: [infrastructure](../infrastructure.md#health-checks).

## Common failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| An app bounces between itself and auth, or its `/auth/callback` answers 503 | The app's `*_SSO_CLIENT_SECRET` is missing or differs between the API and the web app | The owner sets the same value (at least 32 characters) for both; [troubleshooting](../troubleshooting.md#infinite-redirect-loop-on-sign-in) |
| Sign-in loops after the code step | `AUTH_APP_URL` wrong, or `AUTH_ALLOWED_RETURN_HOSTS` on auth lacks the app's host | The owner corrects the variable and redeploys with the owner's go ([env](../env.md)) |
| Return link goes to the account home instead of the app | `returnTo` failed the safe-return check (`src/lib/return-to.ts`) | The target host must be allowed; check the host list |
| Emails look unstyled or are not sent | The email render endpoint fails or `EMAIL_RENDER_SECRET` differs from the API's | Check auth logs and the shared secret |
| 401 from the session exchange | Session expired or revoked | Clear the cookie and sign in again |
| Old password, security or sessions links return 308 | By design: those pages moved to the account app (ADR-0057) | Use `account.barrels.gd` |

## Roll back

Application rollback is a redeploy of the previous release's images, by digest, through
the **Deploy** workflow; follow [release runbook, rollback and redeploy](release-runbook.md#rollback--redeploy).
It never undoes database migrations (see the same section). Tell the owner before and after:
production deploys need the owner's go. For an incident, start with the
[incident runbook](incident-runbook.md).

Do not roll back the API image to a release from before encrypted TOTP support without
reading the warning in the incident runbook (Rollback). Signing out here signs the person
out of every Barrels app.
