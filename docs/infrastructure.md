# Infrastructure Guide

**Status:** Active reference  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-11-29

This guide documents the operational infrastructure implemented in this repo today. For first-time server setup see [deployment.md](deployment.md). For local development failures see [troubleshooting.md](troubleshooting.md).

## Runtime Topology

Staging and production run as Docker Compose stacks on dedicated DigitalOcean droplets:

| Environment | Compose project | Compose file | Domains |
| --- | --- | --- | --- |
| Staging | `grenmet-staging` | `infra/docker/docker-compose.deploy.yml` + `staging.env` | `*.staging.barrels.gd` |
| Production | `grenmet` | `infra/docker/docker-compose.deploy.yml` + `production.env` | `*.barrels.gd` |

Both core droplets are DigitalOcean `s-2vcpu-4gb` (4 GB, 2 vCPU, region `nyc1`)
since 2026-11-12, each running Ubuntu 24.04 and Docker Engine 29.

State on 2026-11-14:

- **Release:** production runs v1.9.0 (released and deployed 2026-11-24; the latest release), published from `main` and
  deployed by the Production Pipeline. The other points below were recorded on
  2026-11-14.
- **Database schema:** `alembic check` was run on production after v1.0.8 and
  reported no differences between the models and the migrated database (the
  follow-up from PR #1304).
- **SSH:** on both droplets the administrator logs in as the `deploy` user. On
  staging that user has sudo, and root login and password login over SSH are off
  ([host hardening runbook](operations/host-hardening.md), step 2).
- **Restarts:** a reboot (with package updates) has been pending on both
  droplets since 12 Nov 2026; check with the owner before assuming it was done.

Each stack includes:

- `db`: PostgreSQL 18 on staging since 2026-11-14; PostgreSQL 17 on production until it runs the upgrade in [the PostgreSQL 18 upgrade plan](operations/postgres-18-upgrade.md) (the image, data mount and volume move together). The same server hosts separate databases for FastAPI (which also holds the `events` schema, ADR-0003), `wxwatch`, `wxproducts`, `janitorial`, `transport`, `eregister` and the CMS (`gms_cms`).
- `api`: FastAPI backend on internal port `8000`.
- `prestart`: one-shot FastAPI migration/bootstrap container, including all domain Alembic histories and create-once catalogue seeds.
- `redis` + `worker`: Redis and the arq background worker (CAP publish jobs, notification and email outboxes, retention purge; see `src/worker/AGENTS.md`).
- `web-cms`, `web-auth`, `web-admin` (Barrels staff console), `web-gmsadmin` (GMS/GAA portal), `web-docs`, `web-gms`, `web-signal`, `web-mbia`, `web-events`, `web-cap`, `web-gmsdash`, `web-bookings` and `web-account`: thirteen configured web services (recounted from `docker-compose.deploy.yml`). The former `wxwatch`/`wxproducts`/`hr`/`salesbus` apps remain path-prefixed routes inside `web-gmsadmin`.
- `proxy`: Traefik v3, terminating HTTPS and routing by host.
- `adminer`: present in staging only in the current compose files.

### Memory baseline and limits

Every deploy service has a `mem_limit` (issue #2657, ADR-0073 phase 0); the reasoning is in the comment block at the top of `infra/docker/docker-compose.deploy.yml`, and `scripts/guardrails/compose-memory-limits.test.mjs` keeps it. Each host has 3.8 GB RAM and 2 GB swap. `docker stats` baseline, 4 Dec 2026, in MiB:

| Service | Production | Staging | Limit |
| --- | --- | --- | --- |
| api | 327 | 359 | 1g |
| worker | 233 | 226 | 768m |
| nhc-worker | 213 | 96 | 640m |
| db | 106 | 105 | 768m |
| proxy | 52 | 57 | 256m |
| redis | 26 | 26 | 128m |
| traefik-socket-proxy | 3 | 3 | 64m |
| web apps (13) | about 1,200 together | about 1,300 together | 128m to 384m each |

## Deployments

A push to `staging` runs `pipeline-staging.yml`: CI, applicable image builds, and
deployment with the `staging` tag. Publishing a release runs `pipeline-prod.yml`,
which promotes the image digests that staging deployed and verified for the same
git tree and deploys them under the release tag; nothing is rebuilt. Merging to `main` does not build deployment images or deploy.

The shared `deploy.yml` layers the committed environment file with temporary
`.env.secrets`, validates Compose, starts Postgres, ensures databases exist, and
starts the stack with migrations and health checks. It removes the secrets file
in cleanup. Runtime containers still hold their configured environment values.

The **Deploy**, **Deploy to Production**, and **Deploy to Staging** manual entry
points redeploy existing images. Supply an explicit tag and use the matching
release workflow ref for rollback. See the [release runbook](operations/release-runbook.md).
For a fallback without CI, use the [manual procedure](deployment.md#manual-deploy-fallback--no-ci).

This inventory describes the configured target layout. Confirm the relevant
pipeline succeeded before treating a new service or domain as live.

## Health Checks

FastAPI exposes two implemented probes:

| Probe | URL | Expected response | Meaning |
| --- | --- | --- | --- |
| Liveness | `/api/v1/utils/health-check/` | JSON `true` | Process is running |
| Readiness | `/api/v1/utils/ready/` | `{"status":"ready"}` | App can reach Postgres and the bot check is configured (required in production, #2665). `"bot_check":"emergency_off"` in the answer means production runs with that requirement switched off |

Environment URLs:

| Environment | Liveness | Readiness |
| --- | --- | --- |
| Local | `http://localhost:8000/api/v1/utils/health-check/` | `http://localhost:8000/api/v1/utils/ready/` |
| Staging | `https://api.staging.barrels.gd/api/v1/utils/health-check/` | `https://api.staging.barrels.gd/api/v1/utils/ready/` |
| Production | `https://api.barrels.gd/api/v1/utils/health-check/` | `https://api.barrels.gd/api/v1/utils/ready/` |

Deployment requires FastAPI liveness and the health checks for every routed web container (`/api/health`). External web-root checks are logged but non-fatal. FastAPI readiness (`/utils/ready/`) gates traffic: the API container's Compose healthcheck and Traefik's load-balancer check both use it, so a container that is not ready leaves rotation. It answers 503 when the database is unreachable or its schema is behind the release, and 200 when the schema is current or ahead (an older image during a deploy or a rollback, which additive migrations keep working).

## Incident Triage

Start with the smallest failing boundary:

1. DNS and TLS: verify the host resolves to the expected droplet and Traefik can issue certificates.
2. Stack status: inspect the target project with `docker ps` and the configured container health states.
3. API liveness and readiness: check both probes above.
4. Logs: inspect `prestart`, `api`, `proxy`, `db`, then the specific web service.
5. Database: verify `db` is healthy and the target database exists.
6. Recent deploy: compare the failing service image tag with the last successful workflow run.

Emergency, bot check: a production deploy is refused unless the bot check is fully configured (#2665). The same requirement applies to a rollback deploy and to the database upgrade workflow, because each renders the production environment again. `TURNSTILE_EMERGENCY_OFF=true` (GitHub production variable) is the way past it; it does not switch any form's check off, and it must be removed afterwards (`docs/env.md`).

Useful commands on a server (confirm names with `docker ps -a`):

```bash
docker ps -a --filter label=com.docker.compose.project=grenmet
docker compose -p grenmet logs api --tail 100
docker logs grenmet-prestart-1 --tail 100
docker logs grenmet-proxy-1 --tail 100
docker logs grenmet-db-1 --tail 100
```

For staging, use project/prefix `grenmet-staging`. Compose operations require the
explicit Compose file, committed environment file, temporary secrets, and project
arguments shown in the [manual procedure](deployment.md#manual-deploy-fallback--no-ci).

## Backups and Restore

`.github/workflows/backup-database.yml` runs daily at 02:00 UTC on the self-hosted production runner and can also be dispatched manually. Its credentials come from the `production-backup` GitHub environment. The existing Spaces bucket and `production/YYYY/MM/DD/` layout are retained. Set environment variable `CMS_BACKUP_ENABLED=true` there when production CMS is provisioned to include `gms_cms`; until then the six other databases are required (Events lives in the main database). The staging monitoring pilot adds opt-in daily backups and weekly restore drills; see [activation gates](operations/analytics-monitoring.md#cicd-ownership-and-activation).

Implemented backup behavior:

- Dumps `app_prod`, `wxwatch`, `wxproducts`, `janitorial`, `transport` and `eregister`, plus `gms_cms` when `CMS_BACKUP_ENABLED=true`, with `pg_dump --format=custom --compress=9`.
- Encrypts every dump with [age](https://age-encryption.org) before it leaves the host (#2356). The public recipient is committed in `infra/backups/age-recipients.txt`; the private key is held offline by the owner and is in no repository, runner or GitHub setting, so no job can decrypt. Only `<database>_<timestamp>.dump.age` objects are uploaded (daily layout), `<database>.dump.age` in the `backup-core.py` batches and `surface.dump.age` in the weather backup. The plaintext dump is deleted right after upload and by an always-run cleanup step.
- Needs `age` on the production runner. The job stops at its first step with a clear error when it is missing and never falls back to a plaintext upload. One-time owner step on the runner host: `sudo apt-get install -y age` (Ubuntu package, no unpinned download).
- Restores each dump into a temporary database to verify integrity (before encryption).
- Uploads each encrypted dump to DigitalOcean Spaces under `production/YYYY/MM/DD/`.
- Keeps the local `.dump.age` files for `BACKUP_RETENTION_DAYS=30`.
- Restore: download the `.age` object, decrypt it with the owner-held key (`age -d -i <key file> -o <name>.dump <name>.dump.age`) and restore as described in [the restore runbook](operations/restore-drill.md#encrypted-backups). Objects written before 2026-12-10 are plain `.dump` files until the 30-day lifecycle rule expires them.

### Hosts that need `age` (#2356)

Every host that runs a backup needs the `age` binary, because each backup stops before any dump when it is missing and never uploads plaintext:

| Host | Backup that runs there |
| --- | --- |
| Production core runner (`self-hosted, production`) | `backup-database.yml` (daily), pre-deploy `backup-core.py` |
| Staging core runner | `backup-core.py` before a staging deploy and the staging monitoring backups |
| Both weather droplets (staging and production) | `weather-backup.py`, run by `scripts/production/weather.py` before every weather deploy |

On each host, once, as a sudo user (Ubuntu package, no unpinned download), then check it:

```bash
sudo apt-get install -y age
command -v age && age --version   # must print a path and a version
python3 scripts/production/age_backup.py check && echo "age and recipient OK"
```

Run the last line from a checkout of the repository on that host. A weather deploy on a droplet without `age` fails at the backup step, before any service is stopped.

The weekly isolated restore in `monitoring-maintenance.yml` has no private key: for `.age` objects it checks the age header only and starts no restore container. The report status is then `encrypted-not-restored` (or `partially-restored` with older plain objects), with restored and header-checked counts apart, and the run raises a warning annotation instead of a pass (`.dump` objects from before encryption are still restored until they expire).

### Retention table

Idea taken from wmo-raf/climweb-backup-sync (archived; its README gives daily database copies for 10 days and weekly media archives). Nothing here copies code.

Checked against the code on 2026-11-29 (`backup-database.yml`, `backup-core.py`, `backup-files.py`, `weather-backup.py`, `monitoring-maintenance.yml`, `restore-drill.yml`). Production and staging differ, so each has its own column.

| Copy | Production (as implemented) | Staging (as implemented) | Proposed for WAL-G (not built) |
| --- | --- | --- | --- |
| Daily database dump on Spaces (`backup-database.yml`) | One a day at 02:00 UTC under `production/YYYY/MM/DD/`. The workflow never deletes old dumps; the bucket's lifecycle rule decides. Since 9 Dec 2026 `grenmet-backups` has one rule, `production-30-days` (prefix `production/`, expiration 30 days, enabled, set by the owner), which covers this prefix. Nothing in CI checks that a rule covers it | None: this workflow is production only | Keep 10 days (owner approval; the bucket rule keeps 30 days) |
| Daily dump files on the runner | 30 days (`BACKUP_RETENTION_DAYS`) in `/var/backups/grenmet` | None | Same |
| Core backup sets (`backup-core.py`) | `production/core/<batch>/` with a `success.json` per set. The script refuses to run unless an enabled 30-day expiration rule covers the prefix, so 30 days. Runs only when started by hand (`core.sh backup`, or a manual monitoring-maintenance dispatch) | `staging/core/<batch>/`, 30 days, enforced the same way. Daily at 02:17 UTC by monitoring-maintenance, only once `MONITORING_MAINTENANCE_ENABLED=true` in `staging-backup` | Replaced by base backups |
| Core set files on the host | 30 days under `/var/backups/grenmet/production/` | 30 days under `/var/backups/grenmet/staging/` | Same |
| Object, Sutron and weather snapshots (`backup-files.py`, `weather-backup.py`) | `production/objects/`, `production/sutron/` and `production/weather/`; each script refuses to run without a 30-day expiration rule, so 30 days. Objects and Sutron with `core.sh backup` (by hand); weather before each weather deploy | Same prefixes under `staging/`, 30 days | Weekly, keep 5 weeks (media tier) |
| Weekly full base backup (WAL-G) | Not built | Not built | Keep 5 weeks |
| Continuous write-ahead logs | Not built | Not built | Keep from the oldest kept base backup to now |
| Restore drill, newest copy | 1st of the month (`restore-drill.yml`, [restore drill](operations/restore-drill.md)) | Weekly on Sunday at 04:17 UTC by monitoring-maintenance, once enabled; or dispatch `restore-drill.yml` with `environment: staging` | Same |
| Restore drill, oldest kept copy | 15th of the month (`restore-drill.yml`, `pick: oldest`) | Dispatch `restore-drill.yml` with `environment: staging` and `pick: oldest` | Restore the oldest base backup plus its logs |

Acceptance for #1416: this table is written for production and staging, and the monthly drill restores the oldest kept copy on the 15th. The WAL-G rows stay proposals.
Retention values are a policy choice and stay proposals until the owner confirms them. The 30-day rules are checked by the scripts each time they run; the daily dump prefix has no such check. Its coverage rests on the single bucket rule `production-30-days` (prefix `production/`, 30 days, set 9 Dec 2026), which also covers the core, objects, sutron and weather prefixes; if the rule is ever changed, re-read it in the Spaces console.

Until a shorter schedule is implemented, the practical RPO is at most 24 hours for data covered by this workflow. RTO must be proven by restore drills; the internal programme target is under 2 hours, but that should not be treated as verified until a timed restore has passed.

Restore drill outline:

```bash
# On a controlled server, never directly on production first.
docker exec -i grenmet-db-1 createdb -U "$POSTGRES_USER" restore_test
docker cp /path/to/app_prod_YYYYMMDD_HHMMSS.dump grenmet-db-1:/tmp/restore.dump
docker exec -i grenmet-db-1 pg_restore -U "$POSTGRES_USER" -d restore_test /tmp/restore.dump
docker exec -i grenmet-db-1 psql -U "$POSTGRES_USER" -d restore_test -c "\dt"
docker exec -i grenmet-db-1 dropdb -U "$POSTGRES_USER" restore_test
```

For a real production restore, stop dependent app containers first, restore to the exact target database, then run readiness checks and application smoke tests before reopening the service.

## Access Review

Review these access points at least quarterly and after staff changes:

- GitHub repository collaborators and branch protection.
- GitHub environment secrets and required reviewers.
- Self-hosted runner access on each droplet.
- SSH users on droplets.
- Traefik and Adminer basic-auth credentials.
- FastAPI superusers, roles, permissions, and role assignments.
- Resend, Sentry, PostHog, GHCR, and DigitalOcean access.

Owner hardening runbooks (step-by-step, with verify and undo for each step):

- [Host hardening](operations/host-hardening.md): updates, SSH, fail2ban, DigitalOcean Cloud Firewall, runner least privilege.
- [Cloudflare proxy](operations/cloudflare-proxy.md): orange cloud, Traefik trusted ranges, visitor hops, origin firewall and cache rules, switched by `CLOUDFLARE_PROXY_ENABLED`.
- [Domain security](operations/domain-security.md): registrar lock, DNSSEC, wildcards, CAA, Microsoft 365 mail, DMARC.
- [Account 2FA checklist](operations/account-2fa-checklist.md): provider 2FA and read-only audit tokens.
- [Sentry hardening](operations/sentry-hardening.md): organization privacy and scrubbing settings.

## Current Operational Gaps

These are not implemented as repo-level controls yet:

- Centralized log storage and retention. API and worker warnings and errors go to Sentry Logs, scrubbed (`apps/api/fastapi/AGENTS.md`, Sentry Logs); the full container output (including Traefik access logs) still stays on each host for its Docker log rotation (3 × 10 MB per container) and is lost when a container is replaced.
- External uptime monitoring and alert rules in production. Better Stack is the provider (ADR-0037): monitors and heartbeats are defined in `scripts/monitoring/betterstack.json`; all ten production monitors and the three production heartbeats (probe runner, backup, worker poll) are on, with email alerts only (checked in the dashboard 1 Dec 2026).
- OpenTelemetry for the FastAPI app. The vendored CAP Composer has OTEL support, but the main FastAPI app currently uses Sentry plus request logs.
- Verified Redis-backed rate limiting in each environment. `src/rate_limit.py` uses `REDIS_URL` (set in `docker-compose.deploy.yml`); only a deployed check is missing.
- Timed, end-to-end recovery drills proving application recovery and RTO. The backup workflow already restores each database dump into a temporary database and checks for tables. The [restore drill](operations/restore-drill.md) (ADR-0021) now restores every database into a throwaway container and checks migrations and row floors; it passed against the production backup on 2026-11-04 and end to end on 2026-11-09 ([#926](https://github.com/barrels-grenada/grenmet/issues/926)). It now runs monthly (the 1st, 05:30 UTC) and a failed run opens an issue. Still open: the opt-in `api_check` that starts the application, which is built but unrun.
