# Release Promotion Runbook

**Status:** Active reference  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-12-01

How a change ships from `dev` to production. Agents (Claude Code / Codex) run
local verification, push their task branch, open a PR into `dev` and merge it
once CI is green and the review is clean. The `dev → staging` PR is automatic
(owner, 2-3 Dec 2026): `promote-staging.yml` opens and merges it at the 09:00
and 17:00 cuts (`PROMOTE_STAGING_ENABLED=true`; `docs/scrum.md` → Daily release
train). Agents never open, edit or merge it by hand while that is on, and do
not arm auto-merge; a manual cut (section 2) happens only when the owner asks
with the automation off or held. Staging is checked the same evening and the
owner makes the go or no-go call from 21:00 every night (owner, 1 and 2 Dec
2026); automatic rollback is on. Main merges and
production publication or deployment require separate explicit authorization
(see `AGENTS.md`).

Branch flow: `task → (PR) → dev → (PR) → staging → (PR) → main → (release vX.Y.Z) → prod`.
Integrate current `origin/dev` into the task branch and validate before opening
the PR; if `dev` advances, integrate and revalidate. Never force-push or bypass
hooks. Promotion is always via PR; reuse an open promotion PR. Rulesets enforce
the required checks on `staging` and `main` PRs; `infra/github/rulesets.json`
is their committed copy and `pnpm guardrails:rulesets` checks it.

A promotion PR whose merge result has the same git tree as a dev commit that
passed every required check reuses those results: its CI skips the suites and
the gates report success in about a minute (`scripts/ci/promotion-verified.mjs`,
#1239). If anything does not match (a commit that did not come from dev, a
failed or cancelled check on that dev commit, an API error), the PR runs the
full suite. On `main` pushes only the API workflow runs, to keep the default
branch's security scans current; production deploys only images staging verified.

A deploy skips a migration service (prestart, cms-migrate) whose image and
configuration already completed against the same database: same volume, same
databases and the same Alembic revision (#1239). After any manual change to a
database outside a deploy (a restore, a dropped table, a hand-run migration),
run the next deploy with `FORCE_MIGRATIONS=1` on the environment, or delete
`~/.local/state/grenmet-deploy/<project>/migrated` on the host.

## Pull-request check selection

With the repository variable `CI_PATH_SELECTION` set to `enforce` (or `on`, the
same switch), a pull request
**into `dev`** runs only the expensive checks its changed files can affect. Everything else runs everything: pull requests into `staging` and
`main`, pushes to `dev`, `staging` and `main`, merge-group, scheduled and manual
runs. Selection is by job, never by a workflow-level `paths:` filter (a workflow
that never starts leaves a required check pending forever). The code is
`scripts/ci/select-checks.mjs` (tests: `scripts/ci/select-checks.test.mjs`,
`scripts/guardrails/ci-path-selection.test.mjs`); `select-images.mjs` applies it
to the API and web workflows, and `e2e.yml`, `codeql.yml` and
`api-breaking-changes.yml` call it from a `changes` job.

| Changed path | Runs (besides the always-on checks) |
| --- | --- |
| docs (allowlist): `*.md`/`*.mdx` under `docs/`, `*.md` under `.claude/`, `.agents/`, `.codex/`, `.devcontainer/`, `.vscode/`, root `*.md` and `LICENSE*`. Every other file in those folders, and any other `*.md`/`*.mdx` (apps, packages, scripts, infra, so `apps/web/*/AGENTS.md`), selects everything | nothing extra; `Type Check` and `Peer Dependencies` are skipped too (#3140) |
| `apps/web/commit/content/**` | web tests (the app's tests read the posts) |
| `apps/web/**`, `apps/pwa/**`, `packages/**` | web tests, browser journeys, CodeQL JavaScript; core storage integration when `apps/web/cms/**` or `packages/**` |
| `apps/api/**` | API suite (3 shards, fuzz, coverage floor, API documentation, Ruff/mypy, Trivy), core storage integration, API breaking changes, CodeQL Python; `src/**` and `openapi.json` also web tests and browser journeys |
| `packages/api-client/**`, `openapi.json` | API suite, storage, API breaking changes, web tests, browser journeys |
| `docs/api/**`, `docs/ports.md` | API suite and storage |
| `packages/gms/**`, `apps/web/{bookings,hr}/src/app/**`, `apps/web/gaa-admin/drizzle/**` and two fixtures the API tests read | the above web rules plus the API suite |
| `surface/**` | SURFACE job only |
| `.github/**`, `scripts/ci/**`, `infra/github/**`, `infra/docker/**`, root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `turbo.json`, `biome.jsonc`, any `tsconfig*.json`, `Dockerfile*`, `package.json`, `pyproject.toml`, `uv.lock` | everything |
| any other path (including other `scripts/**`), an empty or unreadable change list, more than 2000 files | everything |

Always on, whatever changed: Secret Scan, Gitleaks, Repository Guardrails,
Repository Drift, Rulesets match snapshot, Labeler, Biome Check, api-client,
Select image checks, plus Peer Dependencies and Type Check except on a docs-only
pull request into `dev` (`webchecks=false` from `select-images.mjs`). Image builds keep their own
per-app selection.

The gates stay strict. `CI Success` and `Build Web Apps` pass a skipped job only
when the selection output said it was not needed; a failed, cancelled or
otherwise skipped job fails them, and so does a failed selection job. If the
changed files cannot be listed, selection falls back to every check. The
required check names did not change, and the required checks are never
skipped on a push to `dev`, which promotion relies on.

**Rollout switch** (repository variable `CI_PATH_SELECTION`, Settings, Secrets
and variables, Actions, Variables): `off` runs every check as before; `shadow`
(the default when the variable is unset, empty or unknown) also runs every check
and only records what selection would have skipped, in each run's job summary
and as the `ci-selection` artifact of the Browser journeys run (PR number, head
sha, per-group decisions); `enforce` (alias `on`) applies the selection. One exception in
`shadow` (#2623): a diff that selects nothing (only the docs row above, not an
empty diff) skips the selected checks already, as the image and suite selection
in `select-images.mjs` always has; it leaves no shadow record. Roll out in this order:

1. Leave the variable unset (shadow) and merge this change.
2. After one week of pull requests into `dev`, run
   `node scripts/ci/selection-report.mjs` (needs `gh`; `--limit 200` runs by
   default). It lists every check that selection would have skipped but that
   failed on the same head (a wrong skip) and exits 1 if there is any.
3. Only if there are no wrong skips, the owner sets `CI_PATH_SELECTION` to `enforce`.
   Any wrong skip: fix the path map first (`select-checks.mjs`), keep `shadow`,
   and measure another week.

**Pull-request remote cache reads (#3267).** Pull requests never write the signed
Turbo remote cache. With the repository variable `TURBO_PR_CACHE_READ` set to
`true`, same-repository pull requests read it (`TURBO_CACHE=local:rw,remote:r`,
signing key present, OIDC login on). Leave it unset until the Vercel policy for
pull-request subjects has been decided (ADR-0053, amendment): unset keeps the local cache only.

**Force a full run:** add the `ci:full` label to the pull request, then push a
new commit (a re-run reuses the old label list). Create the label once with
`gh label create ci:full --repo barrels-grenada/grenmet`.

**Extend the map:** edit `classify()` in `scripts/ci/select-checks.mjs` and add a
row to the table in `scripts/ci/select-checks.test.mjs`. When a test starts
reading a repository path from the other side (an API test reading a web file,
or the reverse), add that path to `apiReadsPath` or `webReadsPath`; the
guardrail test fails when an API test mentions a top-level folder the map would
skip.

## 1. Pre-flight on dev

- Dev CI is green on the head to promote. CI is the gate: do not re-run the full
  `pnpm check:ci` or `pnpm type-check` locally (promotion reuses dev's results when
  the tree matches; a local full run is killed by the memory cap, use
  `turbo run <task> --concurrency=2` if one is ever needed).
- Every merge into `dev` restarts dev CI and changes an open promotion PR. Land the
  last PRs back to back, open the promotion PR, and hold further merges into `dev`
  until the owner has merged staging.
- Run the `/pre-merge` check (types, lint, Docker names, env drift, API-client
  sync, Actions pinning). Fix findings before promoting.
- `git status` clean, `dev` pushed.
- A commit that touches a FastAPI route or schema file must also stage the
  regenerated `openapi.json` and client. When the regenerated document is
  identical (a pure refactor), end the commit message with the trailer
  `API-Contract: unchanged` instead. The `commit-msg` hook
  (`.husky/commit-msg`, `scripts/guardrails/check-blast-radius.mjs`, #1512)
  reads the trailer, so the commit is accepted locally and not only in CI; the
  OpenAPI regeneration check in `ci-api.yml` still proves the claim. The
  trailer covers the OpenAPI document only, not `docs/api/contracts.md`.
- Events lives in the main database as the `events` schema (ADR-0003), so it needs
  no separate secret or database. Verify an Events sign-in and persisted save/RSVP
  on staging. Core backup and restore acceptance require seven databases (the
  separate Events database is gone). Owner follow-up after the first deploy of this
  change: drop the old `events_staging` database on staging.

## 2. Promote dev → staging

- **Automated (when `PROMOTE_STAGING_ENABLED` is `true`):** `promote-staging.yml`
  creates or updates the `dev` to `staging` PR every day at 09:00 and 17:00
  Grenada time and arms auto-merge on it (staging only). Agents then do not open, edit or
  merge that PR. `staging-smoke.yml` tests the deployed staging and comments the
  result; review that and do the signed-in checks. Setup, hold and recovery:
  `docs/operations/staging-promotion-automation.md`. The steps below apply
  only to a manual cut, which happens only when the owner asks, with the
  automation off or held.
- When the owner asks for a manual cut, the Scrum Master opens or updates the
  promotion PR with a recap (`docs/scrum.md`). Agents never open or merge the
  staging PR while the automation is on, nor after ordinary merges into `dev`.
  Reuse an open PR.
- Review the entire promotion diff; exclude unrelated or unfinished work.
- The owner merges the PR into `staging`. Agents do not merge it or arm
  auto-merge (the owner may arm it:
  `gh pr merge <num> --auto --merge --match-head-commit <sha>`). The staging
  ruleset requires `CI Success` and `Build Web Apps`, which aggregate every API
  and web CI job, plus `api-client`, `Biome Check`, `Type Check` and
  `Peer Dependencies`; GitHub merges only when all pass. If a job is added
  outside those aggregates, add it to an aggregate before relying on
  auto-merge. Never use an admin bypass; the agent hook blocks `--admin` and
  any agent merge whose base is not `dev`.
- If dev advances, review and verify the new head. Fix failures locally and
  revalidate before pushing; do not blindly retry CI.
- The push to `staging` triggers `pipeline-staging.yml`, which promotes the
  images `dev-images.yml` already built for the same git tree (it dispatches the dev build itself when it
  never ran, and waits up to 45 minutes), after checking the required checks passed on the
  dev commit, then deploys them. It does not rebuild or re-run CI. A successful
  deploy does not mark them verified: `staging-smoke.yml` does, only after both its smoke and journeys jobs pass on that commit (the end-to-end testing decision (#3077)).
- Verify the staging deploy job succeeded: `gh run list --workflow=pipeline-staging.yml --limit 1`

### The release gate: green journeys on the exact commit

Production receives a commit only if the `Staging Smoke` run for it passed both
the smoke and the journeys jobs (the end-to-end testing decision (#3077), owner decision 9 Dec 2026). Only the
final `verify` job of that run adds `staging-journeys-verified-tree-<tree>`, so a red or
aborted run leaves the tree unverified and `promote production` fails with "no
staging-journeys-verified-tree digests". It never blocks the next 09:00 or 17:00 staging
cut: the next tree is verified on its own run. Residual risk: the journeys test the
commit staging serves (checked by the ready `release` field), not a recorded list of
digests; `verify` tags the digests in the `staging-sha-<commit>` tags that only
`promote staging` writes and lists them in its summary.

- **Journeys aborted** ("Aborted without testing" or "Staging changed during the
  run"): a deploy landed or staging was not serving that commit. Re-run on the
  same commit once staging is steady and still serves it: `gh run rerun <run-id> --failed`.
  A re-run keeps the original commit and does not redeploy it. If a newer
  commit B was deployed meanwhile, the older run can never pass (and `verify`
  refuses a tree when a newer staging deploy started): use B's run instead.
- **A journey failed:** a real failure rides the next cut (`docs/scrum.md`). A
  green re-run of a flaky journey on the same commit verifies it; the flake
  needs an issue.
- **No override (owner decision, 9 Dec 2026):** a red staging night means fix and
  re-run. A wrong journey is fixed on `dev` and rides the next cut. An override
  workflow was left out on purpose: agents use the owner's GitHub login, so
  nobody could independently approve it, and GitHub would create its environment
  unprotected on the first dispatch. It is revisited when there is a second
  trusted reviewer (a Later issue tracks it).

#### Rollout: the transition release and the owner cutover

`workflow_run` workflows run the default branch's copy, so on the first staged
tree that contains the gate, main's `staging-smoke.yml` still has no `verify`
job and nothing writes the new tag. To let that release through:

1. **The transition release ships.** `pipeline-staging.yml` keeps `mark-verified`
   for it, writing the old `staging-verified-tree-<tree>` tag, and
   `promote-images.mjs` accepts the old tag when the new one is absent
   (`LEGACY_VERIFIED_TAG = true`). That release is gated by the old tag, for that
   one release only.
2. **Merge the follow-up (#3114) and wait until it is on staging.** It sets the
   switch to `false`, deletes `mark-verified` and the old-tag code, and adds the
   merge-base guard below. From then on only
   `staging-journeys-verified-tree-<tree>` verifies a tree. Until it is on
   staging, the old job can still write old tags, so do not clean up yet.
3. **Owner cutover.** Hold staging cuts (pause `promote-staging`; see
   `docs/operations/staging-promotion-automation.md`).
4. **Drain or cancel every staging run that started before #3114**, so no old job
   can write an old tag afterwards.
5. **List, then retire.** List the old tags on trees that never reached production
   (read-only):

   ```bash
   GITHUB_REPOSITORY_OWNER=Marcus100 GITHUB_REPOSITORY=Marcus100/grenmet \
     node scripts/ci/promote-images.mjs list-legacy-verified
   ```

   It prints each package version that carries `staging-verified-tree-*` and no
   `production-sha-*`, `staging` or `staging-journeys-verified-tree-*` tag (so
   current digests are never listed). Retire only the versions it lists. On GHCR
   deleting a tag deletes the whole package version and every tag on that
   digest, so never delete one that is not listed. Retiring is the owner's
   decision and the owner's command; this runbook does not give one. Then resume
   staging cuts.

   Why: a release tag cut on a commit from before the gate runs that commit's own
   old workflow and scripts, which still accept the old tag, and a check inside
   that workflow cannot close it (the tag chooses which workflow runs).
6. Also recommended: a `v*` tag ruleset limiting who can create release tags,
   so a release cannot be cut on a pre-gate commit. The merge-base guard in
   `pipeline-prod.yml` (the release commit must contain the gate merge) is
   defence in depth only: a pre-gate commit runs its own old copy.

## 3. Promote staging → main

- `gh pr create --base main --head staging --title "chore: promote staging to main"`
- The owner merges it. Agents do not merge it or arm auto-merge (`AGENTS.md`,
  Git). Merging to `main` does NOT deploy prod — prod is release-gated.

## 4. Publish the release (deploys prod)

- Tag convention: `vX.Y.Z`, strictly increasing (v1.0.0, v1.0.1, …). Releases
  before v1.0.0 used `vN.M` (up to v0.31). The tag IS the image tag — it must be new.
- Easiest: run the **Draft Release** workflow (`gh workflow run draft-release.yml`).
  It picks the next `vX.Y.Z` (patch plus one; pass `-f tag=vX.Y.Z` for a minor or
  major release), creates a **draft** release on `main` with notes
  generated from the PRs merged since the previous release, and prints its URL.
  A draft does not deploy anything; review the notes, then **human publishes**
  it from the Releases page.
- By hand instead: draft notes from merged changes, then **human publishes**:
  `gh release create vX.Y.Z --target main --title "vX.Y.Z" --notes "…"`
- Publishing triggers `pipeline-prod.yml`: promotes the staging-verified
  digests for the tagged commit's git tree (nothing is rebuilt; it fails if
  staging never deployed that tree), then deploys via `deploy.yml` on the
  self-hosted `production` runner. `main` must carry exactly what staging ran:
  no commits on `main` or `staging` that did not come from `dev`. The runner
  must be online or the job queues silently — check with
  `gh run list --workflow=pipeline-prod.yml --limit 1`.
- **Approve the production deployment.** The `production` GitHub environment
  has a required reviewer and accepts only `v*` tags, so the deploy job waits
  in "Waiting for review" until the owner approves it (the run page, **Review
  deployments**, tick `production`, **Approve and deploy**). Nothing reaches
  production before that click; a run left unapproved stays pending and does
  not deploy. Agents do not approve it.

### Release notes checklist

The draft's generated notes only list pull request titles. Before publishing, add:

- **Migrations:** every Alembic revision in the release (`git diff --name-only <last tag>..main -- '*/alembic/versions/*' '*/migrations/*'`), and whether each is additive.
- **Manual steps:** anything an operator must do after deploy, such as choosing alert recipient roles in notification settings or setting a new environment variable.
- **Known gaps:** features that ship switched off, API-only, or without a screen.
- **Rollback note:** whether the previous release still runs against the new schema.

## 5. Verify prod

- `/runtime-env.js` on each web app carries that environment's public settings (site and API address, Sentry, Turnstile key). It is cached up to 60 seconds, including at Cloudflare, so a settings change reaches browsers within a minute.

- API readiness: `curl -fsS https://api.barrels.gd/api/v1/utils/ready/` (the liveness `health-check/` always answers `true`, so it proves only that the process runs)
- Spot-check app domains: `auth` / `admin` / `account` / `gms` / `weather` / `cap` / `gmsdash` / `cms` / `docs` / `signal` / `mbia` / `events` / `bookings` `.barrels.gd`.

## Irreversible data migrations need a verified backup first

`scripts/production/core.sh deploy` runs a `backup-gate` phase before
`migrations` (phases: render-config, auth, disk, pull-verify, backup-gate,
network, databases, migrations, grants, start, smoke). The gate only lists the
backup store, so it runs before `network`, which stops the whole project when
the network's pinned subnet changed. It warns by default and blocks
only when you turn on `enforce`, so a deploy is not yet a guaranteed backup
point (see "Backup gate" below). Scheduled backups run separately
(`monitoring-maintenance.yml`, `backup-database.yml`, `core.sh backup`).
Before any migration that deletes, nulls or hashes existing data:

1. Run the backup for the target environment and confirm it succeeded
   (`backup-freshness.yml`, restore drill if practical).
2. Record the backup id in the release notes.
3. Only then deploy the migration.

Email-hash change: revision `emailhash20261018` is additive and safe to deploy
on its own (set the `EMAIL_HASH_PEPPER` secret first). The destructive "step 2"
(backfill hashes, null plaintext of suppressed and unsubscribed rows, drop the
plaintext suppression column) is not written yet and waits for this gate.

### Backup gate

The `backup-gate` phase checks that the newest nightly dump of each production
database (`app_prod`, `wxwatch`, `wxproducts`, `janitorial`, `transport`,
`eregister`; Events is a schema in `app_prod`, ADR-0003) in the Spaces bucket is
newer than a limit (`DAILY_REQUIRED` in `scripts/production/restore-drill.py`).
The nightly job also dumps the CMS database `gms_cms`, which the gate does not
check.

**Today the gate cannot verify.** The `production` deploy environment does not
have the backup store's read keys (they live in `production-backup`), so every
production deploy reports the backup as unverifiable and, in the default
`warn` mode, continues: the gate passes open. Fix the keys before relying on it. It lists the
`production/YYYY/MM/DD/<database>_<timestamp>.dump` objects written by
`backup-database.yml` and reuses the discovery logic of `restore-drill.py`; it
does not use the unused `latest-success.json` markers.

| Setting | Where | Default |
| --- | --- | --- |
| `DEPLOY_BACKUP_GATE` = `off`, `warn` or `enforce` | repository variable | `warn` |
| `DEPLOY_BACKUP_MAX_AGE_HOURS` | repository variable | `26` |
| `backup_gate_override` | **Deploy** workflow_dispatch input (free-text reason) | empty |

- `off`: no check; the summary says so.
- `warn` (default): a stale backup prints a warning and writes it to the step
  summary; the deploy continues.
- `enforce`: a stale, missing or unverifiable dump stops the deploy before any
  migration, naming each database and its age or what could not be checked. Nothing in the repository sets
  `enforce`; the owner enables it by setting the variable.
- Override: dispatch **Deploy** with `backup_gate_override` set to a reason
  (for a hotfix with a stale backup). The deploy continues and the summary
  records the actor and reason. Setting `DEPLOY_BACKUP_GATE=warn` also unblocks
  a release-triggered deploy. Taking a backup first remains the better option.
- Staging: reported as "not checked", because the scheduled backup covers
  production only.

Migrations are not detected as pending: `prestart` runs `alembic upgrade head`
for seven histories plus the Payload CMS, with no cheap reliable comparison in
`core.sh`. The gate therefore checks on every deploy that has migration
services, not only ones that change the schema.

If the runner lacks the read credentials, the `aws` CLI, or cannot list the
bucket, the summary says exactly what could not be checked. In `warn` the deploy
continues (it fails open, loudly). In `enforce` an unverifiable backup blocks the
deploy before any migration, the same as a stale one, unless
`backup_gate_override` gives a reason. As of v1.3.0 the production deploy job
cannot read the backup store, so set the secrets below before setting `enforce`.
The gate reads
`DO_SPACES_READ_ACCESS_KEY_ID` / `DO_SPACES_READ_SECRET_ACCESS_KEY`,
`DO_SPACES_BUCKET`, `DO_SPACES_ENDPOINT` and `DO_SPACES_REGION`; the read keys
live in the `production-backup` environment, so confirm the `production`
deploy environment can resolve them before relying on `enforce`.

**Stale dumps (issue 2443).** `backup-database.yml` runs at 02:00 and 14:00 UTC.
`backup-stale-alert.yml` runs the same gate at 12:30 UTC with a 20 hour limit; if a
dump is older it dispatches Database Backup and opens (or comments on) an issue. It
needs `DO_SPACES_READ_ACCESS_KEY_ID`, `DO_SPACES_READ_SECRET_ACCESS_KEY`,
`DO_SPACES_BUCKET`, `DO_SPACES_ENDPOINT` and `DO_SPACES_REGION` in the
`production-backup` environment; without them it warns that it could not verify.
Manual fix when a deploy stops at the gate: `gh workflow run backup-database.yml
--ref main`, wait for it to pass, then re-run the failed deploy jobs.

What it does not prove: that a dump restores (the restore drill does), that the
backup contains the data about to be migrated, that the CMS database or object
files are covered, or that the dump timestamp is UTC (the nightly job names files
with the runner's clock). A passing gate is not a replacement for step 1 above
before a destructive migration.

## Migration lock timeouts

Issue 1097 (production v1.0.3): `ALTER TABLE hr.employment_record ADD
COLUMN` waited 19 minutes for a read lock held by a session that had been idle in
a transaction for five days. Every app query on that table queued behind the
`ALTER`. Three guards now stop a repeat from stalling a deploy silently. They cover
the main database's Alembic migrations only (the `prestart` upgrade of the main
history). They do not cover:

- the Payload CMS migration (`cms-migrate`, database `gms_cms`), or
- the weather, eRegister, janitorial and transport Alembic histories, which
  `prestart` also runs. A lock wait in those is not timed out or retried, so it
  can still hang the deploy as before.

- **Migrations fail fast.** `alembic/env.py` sets `lock_timeout` on the migration
  connection (`MIGRATION_LOCK_TIMEOUT`, default `10s`; `0` disables). The setting is
  session-level, not transaction-local, so it survives the commits that Alembic's
  `autocommit_block` makes mid-upgrade (three HR and CAP revisions use it). The
  migration connection comes from a `NullPool` and is closed afterwards, so the
  setting cannot reach app sessions. A statement that waits longer fails with
  `canceling statement due to lock timeout`. The migration connection sets no `statement_timeout`
  (it would abort a long data backfill), only `application_name` `<env>.migrations`. `lock_timeout` limits only the wait for a lock,
  not how long a statement runs.
- **The deploy retries that failure only.** In the `migrations` phase, `core.sh`
  reruns a migration service when, and only when, its output contains that lock
  timeout message. It makes up to `MIGRATION_LOCK_RETRY_ATTEMPTS` attempts (default
  3) and pauses `MIGRATION_LOCK_RETRY_PAUSE_SECONDS` (default 30) between them. Any
  other failure stops the deploy at once. A rerun is safe because each committed
  step stays committed: Alembic commits at every `autocommit_block` and its version
  table records what finished, and Payload records each applied migration. The
  previous release keeps serving until the deploy passes `migrations`.
- **Idle transactions end, for new connections only.** The main async engine passes
  `idle_in_transaction_session_timeout` to every connection it opens
  (`DB_IDLE_IN_TRANSACTION_TIMEOUT`, default `300` seconds; `0` disables). Postgres
  sets it per connection when that connection opens, so a session left over from an
  older release never gets it. A request holds its transaction only while it runs.
  ARQ's default job limit is 300 seconds, but three cron jobs override it (900, 1800
  and 3600 seconds). Those jobs are safe because they hold no transaction during
  their fetch. A connection idle in a transaction for five minutes is therefore
  almost certainly leaked. Watch for `terminating connection due to idle-in-transaction
  timeout` in the logs. The separate weather, eRegister, janitorial and transport
  engines do not set it. The limit can also be set on the application role in the
  database instead.

**Limit of the retry.** Three attempts with a 10-second lock wait and two 30-second
pauses last about 90 seconds in all. That is shorter than the 300-second idle
limit, and the limit does not apply to a leaked session from an older release. So a
deploy can still fail while the leaked session is idle. Expect that and use the
manual steps below.

If the deploy still stops at `migrations` with a lock timeout, find the blocked
statement and the session holding the lock (run as a superuser on the database
named in the error):

```sql
SELECT blocked.pid AS blocked_pid, left(blocked.query, 80) AS blocked_query,
       blocker.pid AS blocker_pid, blocker.state, blocker.application_name,
       blocker.client_addr, now() - blocker.xact_start AS transaction_age,
       left(blocker.query, 80) AS blocker_query
FROM pg_stat_activity AS blocked
JOIN LATERAL unnest(pg_blocking_pids(blocked.pid)) AS b(pid) ON true
JOIN pg_stat_activity AS blocker ON blocker.pid = b.pid
WHERE blocked.datname = current_database();
```

Before ending a blocker, confirm that it is a leaked read: `state` is
`idle in transaction` and `blocker_query` is a `SELECT` (or it is an old app
process that no longer serves traffic). Then end only that session:

```sql
SELECT pg_terminate_backend(<blocker_pid>);
```

Do not end a session that is running a write, a migration or a backup. Then rerun
the deploy. Record the blocker's `application_name` and `client_addr` in the
release notes so the leaking code path can be fixed.

## Build once, promote by digest

Live: PR #1026 (with #1020 and #1025) is merged, and every promotion uses this
pipeline. Issue #1019 is the design.

**Why it works.** `staging` and `main` are merge commits of `dev`, so a commit
there has the same git tree as the dev commit it came from. Images are keyed by
that tree: what staging proved is exactly what production runs.

| Step | Workflow | What happens |
| --- | --- | --- |
| Push to `dev` | `dev-images.yml` | `promote-images.mjs plan` picks the images the change touches (`select-images.mjs`) plus any the previous tree lacks. Those are built, smoke-tested and scanned, then tagged `tree-<tree>`. Unchanged images get `tree-<tree>` on the previous digest. |
| Push to `staging` | `pipeline-staging.yml` | `promote staging` finds the dev commit with the same tree, requires every required status check of the dev ruleset to have passed on it, waits up to 45 minutes for its dev images (dispatching Dev Images when none ran), verifies each image's labels name a passing dev ancestor, retags the digests `staging-sha-<commit>` and `staging`, and deploys. It does not mark them verified. `staging-smoke.yml` runs the smoke and the journeys of the deployed commit, and only its final `verify` job, which needs both green and no newer staging deploy, adds `staging-journeys-verified-tree-<tree>` (`staging-verified-tree-<tree>` is written only by the transition-release `mark-verified` job). |
| Publish a release | `pipeline-prod.yml` | `promote production` takes only `staging-journeys-verified-tree-<tree>` (the old `staging-verified-tree-<tree>` too, during the transition release only) digests, tags `production-sha-<commit>` and deploys. `latest` and the release tag move after the production deploy. |
| Deploy | `deploy.yml` / `core.sh` | The `image_digests` input becomes `DEPLOY_IMAGE_DIGESTS`; `core.sh` refuses any ghcr.io image not in the list. |

**Server side (PR #1020).** `core.sh` pulls only images missing on the host
(`PULL_PARALLEL`, default 4). With `ROLLING_DEPLOY=1` routed services (`api`,
`web-*`) roll in batches of `ROLLOUT_PARALLEL` (`1` is one at a time). The code
defaults are 4 on staging and 2 on production, but the repository variables
set `ROLLOUT_PARALLEL=1` and `PULL_PARALLEL=2`, so both environments roll one
service at a time today.
A new container is probed every 2 seconds while it starts (`start_interval`,
Docker Engine 25 or later; an older engine stops the deploy in the `disk` phase).
A healthy routed container whose Compose config hash is unchanged is kept. After
a failed service no later batch starts. The backup gate, serial migrations,
grants and smoke tests are unchanged.

**Owner actions before the first run.** Create the GitHub environment `build`
(no reviewers, deployment branch `dev`) with the secrets `SENTRY_AUTH_TOKEN` and
`SENTRY_DSN_PRODUCTION`. Without them dev builds pass but skip source-map upload
and the build-time Sentry endpoint. The first dev push after the merge builds every
image (no earlier tree tags), and staging must deploy a tree before production can
release it.

**Runtime settings.** Web images no longer carry the environment's
public settings; see [Public settings at run time](../env.md#public-settings-at-run-time).
On the first staging deploy check `/runtime-env.js` on each app returns staging
values and that Sentry and Turnstile load. The file is cached up to 60 seconds, so
a settings change reaches browsers within a minute.

**When promotion fails.**

| Message or symptom | Cause | Action |
| --- | --- | --- |
| No dev commit with this tree | Something was pushed to `staging` or `main` that did not come from `dev` | Merge the change into `dev` first. Do not push around it. |
| Required checks not green on the dev commit | CI failed or is still running on `dev` | Fix on `dev`, then promote again. Do not re-run blindly. |
| Dev images missing for the tree | `dev-images.yml` failed or never ran | The pipeline dispatches **Dev Images** for that commit and waits up to 45 minutes. By hand: dispatch `dev-images.yml` with `sha` set to the dev commit, then re-run the pipeline. |
| Production: no `staging-journeys-verified-tree` digests | Staging never deployed that tree, or its smoke or journeys were red or aborted on that commit (a deploy mid-run aborts them) | Open the `Staging Smoke` run for that commit. After a flaky or aborted run, re-run it on the same commit (`gh run rerun <run-id> --failed`) while staging still serves it, or use the run of the newer commit when one was deployed; when green its `verify` job tags the tree and `promote production` works. A real failure, or a wrong journey, is fixed on `dev` and rides the next cut: there is no override. |

## Rollback / redeploy

Rollback is a redeploy of the previous release's images. It never rebuilds and it
never undoes database migrations.

**Rolling back across the admin console roles flag (ADR-0070, #2436).** Required
before ANY rollback of the API image below the admission release. A non-superuser
who held a console role has a `barrels-admin` session, and the older release's
refresh does not re-check admission: it rotates and renews any session that is
issued and not revoked, including a dormant one whose browser sat idle during the
rollback. Waiting does not help, so revoke them first. In one transaction run
`UPDATE session SET revoked_at = now() WHERE app_name = 'barrels-admin' AND revoked_at IS NULL AND user_id IN (SELECT id FROM "user" WHERE NOT is_superuser)`
(`user` is a reserved word, so quote it), check the row count, which then counts
live sessions, and commit; also revoke the live `barrels-admin` sessions of every
user who held a console role, whatever their current status. This is needed even if the
`admin-console-roles` flag was never turned on, whenever any console role holder ever
signed in. Turning the flag off is an additional step, never a substitute: it stops
new admissions but does not revoke an issued session.

If promotion cannot run because the dev images for the tree are missing, the
staging pipeline dispatches **Dev Images** for that dev commit itself and waits
up to 45 minutes. To do it by hand: dispatch **Dev Images** (`dev-images.yml`)
with `sha` set to the dev commit, then re-run the pipeline. To redeploy an
existing release, dispatch **Deploy** with `image_tag=sha-<commit>`, the
`image_digests` from the original promotion run summary and, only when you have
no digest list, `manual_redeploy`. A tree that never passed through dev has no
fallback: merge it into dev first.

**Rollback by digest.**

1. Find the last good release and its promotion run: `gh release list --limit 3`,
   then `gh run list --workflow=pipeline-prod.yml --limit 5`. The run summary lists
   the image digests it deployed.
2. Dispatch **Deploy** (`deploy.yml`) with `environment=production`,
   `image_tag=production-sha-<commit>` of the last good release (the images already
   exist) and `image_digests` copied from that run summary. Only when no digest list
   is available, tick `manual_redeploy`; `core.sh` then accepts the commit label or
   a `gd.barrels.build-once=true` image.
3. Watch `gh run watch`, then run section 5, "Verify prod".
4. Tell the owner before and after. Production deploys need the owner's go.

A release made before PR #1026 has no digest list: use its release tag, and select that tag as the workflow ref when it predates the
domain migration so its matching Compose definition is used. The `deploy-prod.yml`
and `deploy-staging.yml` entries delegate to the same Deploy workflow.

**Database.** Redeploying an older release does not undo database migrations. Keep
each release's migrations additive (new tables and nullable or defaulted columns),
and remove old columns or tables only in a later release, once no deployed version
reads them. That is what lets the previous release keep running against the newer
schema. A migration that cannot satisfy this needs a written recovery plan in the
pull request before it merges. Do not run a migration `down` in production to roll
back: restore from the backup named in the release notes only when data is wrong,
with the owner (see [restore drill](restore-drill.md) and the backup gate above).

How the older release starts on the newer schema: each prestart records its
migration lineage (`src/operations/schema_release.py`). An older image's prestart sees
that a newer, compatible release already migrated the main database and skips its
own `alembic upgrade head`, and its readiness (`/api/v1/utils/ready/`) stays 200.
Two limits:

- **Main database only, for the skip.** The weather products, wxwatch, eRegister,
  janitorial and transport databases migrate unconditionally. In images that
  include the preflight (PR #2120, for #2073), prestart runs it before any
  migration (`src/operations/rollback_preflight.py`). If one of those databases is at a
  revision the older image does not ship, prestart exits before migrating anything
  and logs one message that names the database and its revision ids. The rollback
  is refused up front, so nothing is half-migrated, and the recovery is to roll
  forward or restore from backup (this section). An image from before #2120 has no
  preflight: its prestart fails part-way, on an Alembic error for the first
  database that is ahead, instead of this message; the recovery is the same.
  Per-database lineage, which would let such a rollback start, is later work.
  Check the release's migration list before rolling back.
- **Not before the lineage release.** An image from before the lineage tables
  existed (PR #2063) has no such check: rolling back to it fails in prestart and
  its readiness answers 503. Roll back only to releases that include #2063.

**Web public settings.** A wrong site, API or Sentry value is fixed
by correcting the GitHub environment variable and redeploying; no rebuild.

### Automatic rollback

When a published release passes container health but fails external acceptance
(the `smoke` phase of `core.sh`), the `rollback` job of `pipeline-prod.yml` can
redeploy the previous release (issue #2338). It is **on**: the owner set the
repository variable `AUTO_ROLLBACK_ENABLED` to `true` on 2 Dec 2026
(`gh variable get AUTO_ROLLBACK_ENABLED`). To turn it off, delete the
variable or set it to anything else; a failed release then waits for a person,
as before.

How it decides (`scripts/ci/rollback-decision.mjs`, with unit tests):

1. `deploy.yml` passes the failed `core.sh` phase to the pipeline as its
   `failed_phase` output. Only `smoke` is rolled back. Any other phase is never
   rolled back (the rolling start already keeps the old container when a new
   one never becomes healthy, and an earlier failure leaves the previous
   release serving), but it is still reported: the job opens or updates the
   incident issue naming the phase, with "no automatic rollback for this
   phase", and fails the run. An unknown phase (the deploy failed but reported
   none) is reported the same way.
2. The rollback target is the newest published `vX.Y.Z` below the failed tag
   that production accepted, which means its API image carries the release tag
   (`publish-tags` sets it only after a successful deploy). Drafts, prereleases
   and earlier releases that themselves failed in production are passed over;
   if none was accepted, it stops.
3. If any Alembic migration **added** between the two tags (the main history
   and every domain history) has a `CONTRACT = ` marker, it stops: the previous
   code may not run on the contracted schema ("Database" above). Expand-only
   migrations are safe to leave in place. A migration file the previous release
   already shipped was applied while it was live, so a later edit to it does not
   count. Rename detection is off, so a renamed (and possibly edited) migration
   counts as added and is checked.
4. It rolls back at most once per failed release. Before it starts the rollback
   it writes a marker into the `incident` issue for that release; a re-run that
   finds the marker stops instead. Only a marker written by the Actions bot
   counts.
5. The previous release's own Deploy workflow must have the stale-rollback
   guard (the `expected_current_sha` input, below); an older release stops. So
   automatic rollback first works once the release that added the guard is
   itself the release being rolled back to.

On `rollback` it reads the digests production accepted for the previous release
from its release image tags (`<image>:vX.Y.Z`; `publish-tags` sets them only
after a successful production deploy, so they are the digests that release's
promotion summary lists) and dispatches **Deploy** on the previous tag with
`image_tag=sha-<commit>` and those digests. Deploy runs from the previous tag, so
`validate-ref.sh` and that release's own Compose definition apply: it is the
manual "Rollback by digest" above, done by the pipeline. It cannot call Deploy as
a reusable workflow from the release run, because that run's commit is the
failed release and Deploy requires the image commit to match it.

**Stale-rollback guard.** The dispatch also passes `expected_current_sha`, the
failed release's commit. The rollback run waits for the owner's approval, and
production may move on meanwhile, for example when someone deploys a fix by
hand. Before it changes anything (its first phase, `current-release`), `core.sh`
checks that every running `api` container still runs that commit: its image is
tagged `production-sha-<commit>`, or its `SENTRY_RELEASE` is the commit. If not,
it stops with "production is no longer on <commit> (the failed release this
rollback replaces); this rollback is stale and was not applied" and nothing is
changed. A manual Deploy leaves the input empty and skips the check.

What a person still does:

- **Approve the rollback deploy.** The `production` environment's required
  reviewer applies to the rollback too; the incident issue links the run. The
  pipeline waits up to two hours for it to finish and holds the `prod-pipeline`
  queue meanwhile, so a newer release waits behind it. If the wait times out or
  the job fails or is cancelled first while the rollback run still waits for
  approval, the job cancels that run, so a stale run can never be approved later
  on top of a newer release; the rollback is then done by hand if still needed.
  A run that is already deploying is never cancelled (that could leave production
  half-deployed): the incident says it is still running and must be checked. A
  failed cancel is reported in the incident too: cancel that run by hand.
- **Read the `incident` issue.** It is opened or updated for every failed
  production deploy from the pipeline, whatever the phase, and GitHub notifies the repository's watchers, on the phone through
  the GitHub app. It says whether the rollback finished, stopped (a phase
  other than acceptance, no earlier accepted release, a contract migration, a
  previous release without the stale-rollback guard, or already rolled back
  once) or failed. A stale rollback shows as a failed rollback deploy in phase
  `current-release`. A stop or a failure fails the pipeline
  run.
- **Fix forward.** The failed release stays published, but `latest` and the
  release image tags never move to it. Ship the fix in a new release.

The rollback never undoes a database migration, and the older image's prestart
can still refuse to start ("Database" above); that shows as a failed rollback
deploy, and the incident says so.

### Reverting pay after acceptance (bookings)

Migration `bookingpayafteraccept20261126` adds `bookings.booking.pay_after_acceptance`
(boolean, default false) and `accepted_at` (nullable). The schema change is additive,
so the previous image runs against it. The risk is the old **code** reading new rows,
which makes this a revert you should not do while any such row is in flight. Found by
the security review of PR #1953 (issue #1961).

Once the feature is on, rows exist with `pay_after_acceptance = true` and `accepted_at`
set. Reverting to an image from before it means:

- the old expiry worker measures the payment hold from `created_at`, not `accepted_at`,
  so an accepted booking is cancelled early, immediately if the request is old;
- a customer who pays after the revert goes through the old `confirm_paid`, which leaves
  a confirm-every-booking business's booking at `pending`: the customer has paid and
  the booking is not confirmed;
- a `pending` row carrying a deposit that was never accepted is read by the old code as
  a booking to accept without payment;
- running the migration `down` drops both columns, so the distinction is gone for good.
  Do not run it in production (see **Database** above).

**Before reverting such a release,** count what is in flight:

```sql
SELECT status, count(*)
FROM bookings.booking
WHERE pay_after_acceptance
  AND status IN ('pending', 'pending_payment')
GROUP BY status;
```

Drain it first: have each business accept or decline its `pending` requests, and let
`pending_payment` holds be paid or expire. If that is not possible in time, prefer a
**forward fix** shipped as a new release over a revert. Tell the owner either way: a
revert here can take a customer's money without confirming their booking.

Checked against the migration and the model on `dev` (revision, columns, `downgrade()`
and the status values above). The four behaviours of the old code are as reported by
the review of #1953 and were not re-run against an old image.

### Reverting the WiPay migrations (payments)

Migrations `paymentswipay20261121` (WiPay provider, merchant accounts, provider checks)
and `paymentswipaypin20261129` (the configuration pin) add the WiPay schema. Their `downgrade()`
does not drop or narrow recorded work: before any DDL it counts WiPay payments, WiPay
ledger entries, merchant accounts and booking payment links (`bookings.profile`
`deposit_payment_link`). If any count is above zero it stops with
`Downgrade refused, nothing was changed. Found: ...` and the transaction rolls back, so
the database is left as it was. The rehearsal is `tests/payments/test_wipay_migration_rollback.py`.

With no WiPay data the downgrade runs and restores the narrower provider checks, so the
previous image runs against the schema again.

**If a WiPay payment exists, do not force the downgrade.** Dropping `provider_environment`,
`merchant_config_version` and the merchant table would erase the record of what was
charged, under which configuration and to which business. Prefer a forward fix over a
schema rollback. Operator procedure:

1. Rehearse on staging: `alembic downgrade paymentswipay20261121` (this runs the pin
   downgrade). With WiPay rows present it must stop with the refusal above.
2. Count the data in production before any rollback:

   ```sql
   SELECT
     (SELECT count(*) FROM payments.intent WHERE provider = 'wipay') AS wipay_payments,
     (SELECT count(*) FROM payments.ledger_entry WHERE provider = 'wipay') AS wipay_ledger,
     (SELECT count(*) FROM payments.merchant_account) AS merchant_accounts,
     (SELECT count(*) FROM bookings.profile WHERE deposit_payment_link IS NOT NULL) AS payment_links;
   ```

3. If any count is above zero, tell the owner. Reconcile the rows by hand, or archive them
   after a verified backup, and only then run the downgrade with the owner's go-ahead.
   A payment made under an older merchant configuration answers 409 and is never checked
   with the new secrets (docs/env.md, `PAYMENTS_WIPAY_RESPONSE_URL`).

Checked against the two migrations on `dev` (the guard and the counts) and the rehearsal
test. Not run against a production database.

### CMS migrations (Payload, database `gms_cms`)

The `cms-migrate` service runs the Payload migrations in
`apps/web/cms/src/migrations/` on every deploy that includes it. The previous CMS
image keeps working against a newer schema when the migration only adds columns,
tables or enum types with a default or without NOT NULL. Reverting a release
therefore means redeploying the old image and leaving the schema as it is.

| Migration | Change | Old image on new schema? | If the release is reverted |
| --- | --- | --- | --- |
| `20261101_172726_desk_post_types` | Adds `format` (enum, NOT NULL, default `standard`), `media_url`, `author_role` to `desk_updates`, and the matching `version_*` columns to `_desk_updates_v`, plus two enum types | Yes: old inserts omit the columns and the default applies | Leave the schema. Posts created with a non-standard format show as ordinary posts in the old image. `down` drops the columns and loses those values; use it only on staging. |
| `20261029_150427_author_name_and_desk_cover` | Adds `author_name` (live posts) and a cover image reference (desk updates) | Yes (additive, nullable) | Leave the schema |
| `20261029_095750_newsletter_and_social_ticks` | Adds newsletter and social tick columns | Yes (additive) | Leave the schema |
| `20261029_023326_publication_log_and_scheduling` | Adds the `publication_log` table and `publish_at` columns | Yes (additive) | Leave the schema; scheduled posts do not publish while the old image runs |
| `20261029_030000_duty_note_to_live_posts` | Copies duty notes into `live_posts` (data) | Yes | Copied rows stay; do not re-run |
| `20261028_214120_gms_content_data` | Rewrites `desk_updates.kind` values (data) | Check: the old image may not recognise the new values | Restore from backup if values must go back; ask the owner |
| `20261028_214119_gms_content_schema`, `_220706_related_links_paste`, `_223907_social_image` | Content schema, related links and social image columns | Yes (additive); `related_links_paste` also inserts rows | Leave the schema |

Rows describe what each migration's SQL does; read the file before relying on a
row for a release that changes it. Add a row to this table in the same pull
request as every new CMS migration, including "if reverted". Never edit an applied
migration. A destructive CMS migration needs the backup gate above and a verified
CMS dump first (the nightly backup covers `gms_cms` only when it is provisioned).

## Dependabot pull requests

Version updates already target `dev` (`target-branch` in `.github/dependabot.yml`).
Security updates ignore that setting and open against `main`. The **Dependabot
retarget** workflow (`dependabot-retarget.yml`) moves each one to `dev` when it
opens, so it follows dev → staging → main like any other change.

1. **Rebase after a retarget.** The branch was cut from `main`, and a change made
   with the workflow token does not start CI. Comment `@dependabot rebase` on the
   pull request, then review it on `dev` once CI passes.
2. **Vendored apps** (`surface/`, `wis2box/`): apply the bump on `dev` and record it
   under "Local security pins" in `VENDORED.md`, so the next upstream reconcile
   keeps it.
3. **Deliberate pins**, for example `gdal`, which follows the devcontainer's
   libgdal: close the pull request with the reason and make sure an `ignore` entry
   in `.github/dependabot.yml` names it.
4. **Superseded pull requests:** close them only once the bump is on `dev`.

The workflow runs on `pull_request_target`, so it has a write token. It never
checks out pull request code; it only changes the base branch and posts a comment.
Keep it that way.


## CI acceleration rollout acceptance

Phase 1 must pass a real staging deployment before runtime configuration or
manifest promotion changes release behaviour. Local regression tests do not
satisfy that gate. Confirm the run belongs to the reviewed commit, all required
checks pass, migrations and runtime permissions succeed, and external readiness
and page-content smoke checks pass (including the auth form at `/`).

Retain the workflow run URL, commit, runner type, image set, BuildKit build
records and timestamped logs for comparable cold-cache and warm-cache runs.
Record these measurements separately; parallel job durations must not be added
together as end-to-end elapsed time:

| Measurement | Evidence |
| --- | --- |
| Build | BuildKit compilation vertices, excluding image export; record cache hits per image |
| Export | Docker load/export and registry push vertices in BuildKit records |
| Queue | Workflow/job timestamps and runner/environment approval waiting time, separately from execution |
| Migration | Timestamped log interval for `prestart` and `cms-migrate` |
| Startup | Timestamped interval from application start to Compose readiness |
| Functional verification | External readiness and page-content smoke interval |
| Feedback and deployment | Commit-to-required-check completion and trigger-to-successful-deployment elapsed times |

The first successful staging run and its timing evidence are recorded below.
A comparable cold-cache/warm-cache pair is still required before claiming
performance improvement or consistent ten-minute feedback.
Portable runtime configuration, verified release manifests, authenticated
synthetic-account tests, vulnerability baseline review/enforcement, and retained
manifest rollback remain later work. At that acceptance point, vulnerability scans still reported
findings without blocking publication; they do not yet enforce the planned
high/critical policy.


### Phase 1 staging evidence — 7 September 2026

[Staging run 34163246536](https://github.com/barrels-grenada/grenmet/actions/runs/34163246536)
completed successfully for merge commit
`20702e69f5522f6f07ac096da967423938af1bf5`, promoted by
[PR #236](https://github.com/barrels-grenada/grenmet/pull/236).
The run started at 21:28:09 UTC and completed at 21:42:44 UTC.
Image builds used GitHub-hosted Ubuntu runners and `linux/amd64`; deployment
used the self-hosted `grenmet-staging-01` runner.

All code checks, core storage integration, twelve image verification/publishing
jobs, reference validation, and core deployment succeeded. The image set was
FastAPI, auth, gaa-admin, docs, gms, signal, mbia, events, CMS, Hono, and the
separate gaa-admin/CMS migration targets. Weather delivery was disabled and its
publication/deployment jobs were skipped. Duplicate image checks in reusable
CI were intentionally omitted because publishing jobs performed verification.

The [core deployment log](https://github.com/barrels-grenada/grenmet/actions/runs/34163246536/job/101870299875)
records successful API migrations, all four admin-domain migration/baseline
checks, CMS migration completion, and verified FastAPI runtime login/schema
access. Application startup followed those gates. At 21:42:39.859 UTC it reports
`External functional smoke passed`.
That script checks CMS public content, API/admin/CMS readiness, the auth form
at `/`, and `<main` content on docs/weather/signal/mbia/events, rejecting HTTP
and streamed rendering errors. A separate read-only rerun from the agent
workspace also passed. This establishes the automated core staging deployment
acceptance gate; it does not establish authenticated user-flow or rollback
acceptance.

#### Deployment timings

These are elapsed wall times from job metadata and timestamped phase markers,
rounded to the nearest tenth where useful. They are not CPU time.

| Interval | Duration | Measurement boundary |
| --- | --- | --- |
| Pipeline | 14m35s | Workflow creation to completion |
| Web aggregate feedback | 1m37s | Workflow creation to web aggregate success |
| API aggregate feedback | 5m45s | Workflow creation to API aggregate success |
| Initial scheduling | About 3s | Workflow creation to first jobs starting; not an isolated runner-queue measurement |
| Deploy scheduling | About 2s | Reference-validation job completion to deploy job start; approval wait cannot be separated from this metadata |
| Core deployment job | 8m02s | 21:34:41–21:42:43 UTC |
| Image resolution, pull and label validation | 4m26.4s | Resolve/pull marker to database provisioning marker |
| Database provisioning | 2.2s | Provisioning marker to migration marker |
| Migrations and catalogue initialization | 1m05.3s | Migration marker to runtime-permission marker |
| API prestart | About 19.8s | Migration marker to CMS migration marker; includes invocation overhead |
| Admin migrations/baselines | About 22.0s | Included in the FastAPI prestart interval; catalogue seeds run in the same container |
| CMS migration | About 23.5s | cms-migrate creation to runtime-permission marker; includes invocation overhead |
| Runtime permissions | 2.2s | Permission marker to application-start marker |
| Application startup/readiness | 2m09.6s | Application-start marker to external smoke marker |
| External functional verification | 5.8s | External smoke marker to success message |

The API test job finished at 21:33:49, after the last image job at 21:33:27;
code checks therefore remained on the pre-deployment critical path in this run.
The feedback figures use workflow creation, not commit creation, and do not
establish a general commit-to-feedback guarantee.

#### Build and export timings

Values below are BuildKit vertex durations in seconds, not full action durations.
Compilation excludes dependency installation and image assembly. Export vertices
can overlap, so **do not sum the columns** to reconstruct elapsed time.

| Image | Application build | Docker export/load | Registry export/push | GHA cache export |
| --- | --- | --- | --- | --- |
| FastAPI | N/A; uv install vertices 4.0 + 1.3 | 18.0 | 8.9 | 62.9 |
| auth | 30.5 | 4.3 | 3.8 | 82.1 |
| gaa-admin | 35.8 | 5.8 | 5.0 | 96.2 |
| docs | 36.3 | 4.3 | 5.4 | 127.7 |
| gms | 31.4 | 4.7 | 4.0 | 86.0 |
| signal | 22.6 | 3.9 | 3.8 | 79.1 |
| mbia | 23.7 | 4.3 | 3.9 | 79.8 |
| events | 16.5 | 4.0 | 3.9 | 84.8 |
| CMS | 29.8 | 6.1 | 4.8 | 121.8 |
| Hono | 0.4 | 2.7 | 2.9 | 82.2 |
| gaa-admin migration | No application compilation | 44.6 | 6.0 | 100.9 |
| CMS migration | No application compilation | 42.8 | 6.6 | 159.3 |

All nine web/Hono application-build vertices were `CACHED` during publishing;
FastAPI's two uv installation vertices were also `CACHED`. This confirms reuse
within each build/test/publish job. It does not prove cross-environment image
reuse or a fully warm run. Initial application compilation still executed.

GitHub lists 24 unexpired `.dockerbuild` artifacts for this run, one per
verification/publishing build. Download the run logs and artifacts from the
linked run before retention expires. The investigation retained job metadata,
13 job logs, all 24 raw build artifacts and extracted vertices locally under
`/tmp/grenmet-staging-34163246536`; temporary workspace storage is not a durable
release archive. GitHub CLI's automatic artifact extraction reported an invalid
ZIP; separate raw downloads succeeded and matched the listed byte sizes. Measurements above
come from job logs, not decoded build records.

#### Remaining evidence and next investigation

- Obtain comparable cold-cache and warm-cache runs with the same source, runner
  class, image set and configuration. This run alone proves no speedup ratio.
- Measure true runner queue and environment approval time separately if either
  becomes material; current metadata only provides scheduling bounds.
- Investigate cache-export cost and staging image-pull time before buying more
  compute. They are measured costs here, not yet proven reducible overhead.
- Complete dedicated synthetic-account flows and a schema-compatible rollback
  exercise. Neither is established by public smoke checks.
- Keep vulnerability baseline review/enforcement and Phase 2 runtime portability
  as explicit outstanding work. Passing report-only scans is not security-policy
  acceptance, and production has not been used as a test target.


#### Follow-up: worker probes and migration extraction

Operator diagnostics on `grenmet-staging-01` after the successful run showed
1.9 GiB RAM, 637 MiB available, 535 MiB swap used, and root storage 43% used.
Swap occupancy alone does not establish active swapping or explain deployment
latency. Container block-I/O totals are cumulative, not instantaneous throughput.
Five healthy worker probes took 9.7–11.7 seconds each; API probes took
0.08–0.21 seconds. These were steady-state probes around 21:55–21:58 UTC,
not startup measurements.

The worker settings module loaded CAP publishing and database dependencies for
every `arq --check` invocation. Task imports now happen inside the task functions,
with an `on_startup` hook warming and validating them once in the real worker.
The existing host-specific Redis heartbeat, expiry behavior, intervals and CLI
remain intact. This uses arq's documented
[startup hook and health-check mechanisms](https://arq-docs.helpmanual.io/).
Regression tests exercise the actual CLI with present/missing heartbeat values,
and startup with available/missing task dependencies, in fresh Python processes.

Five fresh-process settings imports on the same local workspace had a median
of 1.851 seconds before and 0.320 seconds after the change (about 83% lower).
This measures imports only, not Redis round trips or staging deployment time.
Recheck the deployed worker's health logs after promotion before claiming a
staging speedup. Local database integration tests could not bootstrap because
the available role lacks CREATE DATABASE; the full CI database suite remains
required. Local Docker daemon access was denied, so real container acceptance
also remains required in CI/staging.

The CMS migration dependency layer finished downloading at 21:36:20.829 UTC
and completed extraction at 21:39:11.670 UTC: approximately 171 seconds of
extraction, inside the measured image-pull interval. Registry metadata reports
162,048,837 compressed bytes for that layer. Review migration-only dependency
requirements and measure storage/CPU/memory pressure during deployment before
changing image contents or purchasing compute.

The API suite passed 302 tests in 283.30 seconds in the recorded CI run. CI now
prints its slowest 20 setup/call/teardown durations using
[pytest's duration reporting](https://docs.pytest.org/en/stable/how-to/usage.html#profiling-test-execution-duration).
Keep database isolation intact when considering parallel execution.

Keep BuildKit cache `mode=max` until a comparison proves a better choice:
[Docker documents](https://docs.docker.com/build/cache/backends/) that `min`
exports final-image layers, while `max` also retains intermediate stages.
Changing the mode solely to shorten export risks losing expensive builder cache.

For the next staging deployment, capture `vmstat 1 60` and, if already installed,
`iostat -xz 1 60` during image extraction and startup. Ignore the initial
since-boot sample; correlate subsequent swap-in/out, I/O wait, CPU steal and disk
latency with workflow timestamps. These read-only measurements help distinguish
resource contention from image size and file-count overhead.


#### Follow-up: reduce admin migration dependencies

Staging run [34165847203](https://github.com/barrels-grenada/grenmet/actions/runs/34165847203)
passed all 306 API tests, migrations, readiness and external functional checks.
Elapsed pipeline time was 13m32s versus 14m35s for the preceding run; image
pull/validation was 3m49s versus 4m26s. This is not a controlled cache comparison.
The operator's five post-deployment worker probes took 2.28–5.04 seconds, median
4.33 seconds, versus the earlier 9.71–11.74 seconds, median 10.26 seconds.
That establishes a lower observed median probe time, not sole causation for the
pipeline improvement.

Admin migrations previously deployed the full web application's production
The FastAPI service now owns GAA domain migrations and seeds. Web images no longer package or execute the deleted admin-migrations workspace; deployment migration steps run through the FastAPI migration service.
source-only changes can reuse the packaged dependency layer.

Local `pnpm deploy --legacy --prod` measurements for the original and minimal
packages (same workspace, Linux host, September 7) were:

| Dependency footprint | Web application graph | Migration graph |
| --- | --- | --- |
| Installed packages reported by pnpm | 331 | 15 |
| Regular files, excluding symlinks | 61,239 | 2,807 |
| Sum of regular-file bytes | 624,081,624 | 10,894,860 |

This is about 98.3% fewer dependency bytes. These are unpacked local package
measurements, not compressed Alpine image sizes or measured deployment savings.
The standalone minimal package passed all eleven migration-runtime tests,
including every entrypoint and all four SQL journals. Removing a SQL directory
from a temporary fixture made the check fail. CI now runs the same checks in
the exact migration image with networking disabled before publishing.

This follows [pnpm's portable deploy packaging](https://pnpm.io/cli/deploy) and
[Docker's guidance to omit unnecessary runtime packages](https://docs.docker.com/build/building/best-practices/).
The CMS migration image remains a separate investigation: its Payload runtime
has different dependency requirements. Local Docker daemon access is still
denied, so image verification and actual migration execution must pass CI and
staging before accepting this change. Compare image size, pull/extraction time
and migration success on the next staging run; retain the previous image for
schema-compatible rollback.


#### Verified admin packaging and next CMS reduction

Staging run [34168206336](https://github.com/barrels-grenada/grenmet/actions/runs/34168206336)
passed the admin image's eleven runtime checks, core storage integration,
actual migrations, readiness and external smoke checks. For linux/amd64, registry
manifest layer sizes totalled 211,584,675 bytes before and 61,929,795 bytes after.
The admin dependency layer fell from 151,116,751 to 1,461,355 compressed bytes.
Observed extraction for that layer fell from about 142 seconds to 5.3 seconds;
admin image pull elapsed time fell from 3m40s to 47s. Concurrent image pulls and
cache conditions prevent treating these timings as a controlled benchmark.

The verified admin image index digest is
`sha256:105bdcc940301f78a76ea1dd9cd4f4a7cc3563f5d3be5e31f8ed76ccda3cc09e`.
Total staging pipeline elapsed time increased from 13m32s to 14m22s, while the
deployment job decreased from 7m03s to 6m47s. Pre-deployment work therefore offset
the delivery improvement. CMS remained the last image pull at about 3m15s.

The CMS migration image now uses `packages/cms-migrations`, which retains the
canonical app config and its runtime imports while excluding Next.js UI
packages. Local isolated deployment measurements on September 8 were:

| Dependency footprint | Web application graph | Migration graph |
| --- | --- | --- |
| Installed packages reported by pnpm | 388 | 142 |
| Regular files excluding symlinks | 49,086 | 23,761 |
| Sum of regular-file bytes | 686,071,650 | 204,255,586 |

This is approximately 70% fewer unpacked dependency bytes. It does not establish
compressed image size or staging delivery savings. The reduced runtime loaded
the canonical config and migration modules using Payload's CLI, including with
the email adapter configured. Missing shared tsconfig and missing migration
assets must fail verification. The image smoke gate exercises this path with
networking disabled and test-only configuration; actual migrations remain behind
the database integration and staging gates.

This uses [pnpm's supported portable packaging](https://pnpm.io/cli/deploy),
[Docker's test-before-push pattern](https://docs.docker.com/build/ci/github-actions/test-before-push/)
and [Payload's standard migration flow](https://payloadcms.com/docs/database/migrations).
The `--legacy` deploy flag is pnpm's documented compatibility option for the
repository's non-injected workspace dependencies, not a separate package manager
or an unlocked install. No production credentials or environment files are used
for image verification. Existing pinned base images, non-root runtime users,
migration locks, schema-push refusal and deployment approvals remain required.

This packaging work does not complete the security or release-promotion plan:
reviewed vulnerability enforcement, runtime environment portability, attested
release manifests, authenticated staging flows and a schema-compatible rollback
exercise remain explicit acceptance items. Confirm the CMS image build, actual
migrations and end-to-end staging checks before the next release behavior change.


#### Vulnerability enforcement candidate

The next candidate adds a shared pre-publish image policy gate. See
[the security baseline](../security.md#image-vulnerability-policy) for coverage,
exception requirements and the reviewed findings. It intentionally starts with
no exceptions. The September 8 staging baseline contains fixable high/critical
findings, so remediation is required before a passing promotion. This source
change is not evidence of completed security acceptance. Preserve production
approval and all existing migration and readiness checks while resolving it.


### Next architecture phases

Advance each release-behavior change only after its predecessor passes staging.

| Order | Scope | Acceptance |
| --- | --- | --- |
| 1A | [Legacy service retirement](../deployment.md#legacy-service-retirement): inspect ownership, traffic, mounts and recovery images; stop only reviewed containers | Current routes remain healthy; retired routers disappear; volumes preserved; repeat inventory |
| 1B | Fix the reviewed vulnerability baseline and scan exact runtime/migration images | Fixable HIGH/CRITICAL policy passes; exceptions explicitly owned and limited to 14 days; real migrations pass |
| 2 | Consolidate service inventory and gate all required enabled images, including weather | Missing selection, unexpected skips, failed scans/builds and cancellations block deployment; six required check names preserved |
| 3 | Narrow Docker build inputs and separate builder tools from runtimes | Shared dependencies invalidate correctly; unrelated changes reuse compilation; real container checks and cache measurements pass |
| 4 | Typed runtime public configuration and shared browser loader | Same image digest works with two isolated environment configurations; no secrets or configuration leakage; SSR preserved |
| 5 | Complete release manifests, fingerprints, staging evidence and attestations | Production verifies matching Git tree and fresh security results, then promotes identical digests without compilation |
| 6 | Authenticated synthetic staging tests, retained-manifest rollback and timing comparison | Schema-compatible rollback succeeds; comparable cold/warm runs separate queue, compile, export, pull, migration, startup and external checks |

Current service inventory implementation is read-only and does not change the
deployment sequence. Production interruption tolerance remains an open decision
before choosing overlapping old/new containers. No host resource increase is
assumed. Initial feedback targets ten minutes; report deployment duration
separately and do not treat different commits/cache conditions as a controlled
benchmark.


### Security remediation checkpoint — September 8, 2026

The pending candidate removes package-manager tooling from final Node runtime
and migration stages and adds a fail-closed filesystem check to the shared image
smoke command. The shared Python lockfile updates only cryptography to 50.0.1
and PyOpenSSL to 26.4.0. Isolated CAP signing tests (2) and scraper tests (38)
passed. See [security remediation evidence](../security.md#cryptography-remediation-candidate).

Real image build/scan acceptance is pending; FastAPI/Starlette and CMS embedded
tool vulnerabilities are still unresolved. Keep the security policy enforced;
this checkpoint is not approval to promote a passing release. The legacy staging
containers are stopped with restart disabled, with removal deferred through the
next successful staging deployment.


### Hono runtime image verification — September 8, 2026

The operator built the Hono `runner` target on the development workstation and
ran the shared image smoke command successfully. The final image passed the
package-manager absence check, reported Node v24.18.0, and served `/health` with
HTTP 200 and `status: ok`. Image config ID:
`sha256:480d7e41b9be925c41d083fbe02b2ae4a388d0aabfd291ee917dbc8975cb7a8f`.
The exported image index was
`sha256:6dd74b65f8e556e80c3f7b9046d3f2635825836faf85091d1ba11dd6fad83d84`.

| Observed step | Duration / size |
| --- | --- |
| Entire local build | 273.8 seconds |
| Context transfer | 22.4 seconds / 261.09 MB |
| Workspace dependency installation | 126.3 seconds |
| Source copy | 30.6 seconds |
| Hono build command | 20.9 seconds |
| Production dependency packaging | 7.0 seconds |
| Image export | 6.3 seconds |

Steps overlap; do not sum them as elapsed time. This is one local build, not a
controlled warm/cold comparison or CI benchmark. Broad workspace installation
and context transfer remain measured optimization targets. The operator's Trivy
0.70.0 archive scan with a fresh database passed the repository policy with
`reported: 0`, `blocked: []`, `excepted: []`. Other images remain pending.

### CMS migration security verification — September 8, 2026

The initial workstation build passed the offline Payload configuration, adapter
and migration-module smoke check. It took 549.7 seconds: dependency installation
123.3s, API-client compilation 54.0s, production packaging 142.3s, node_modules
copy 33.0s and export 64.4s (including 35.3s unpacking). Steps overlap. The
690.39 kB context transfer was incremental, not evidence of a pruned build context.
Image config ID: `sha256:119e24468fcd95b2099b9c9e99d83f1ae00e363fea7cee82883b57fcefb892ac`.

Its Trivy 0.70.0 scan reported 133 findings and failed policy with no exceptions.
Blocking findings came from two esbuild binaries (0.18.20 and 0.25.12) and the
native TypeScript 7.0.2 compiler. The follow-up dependency candidate replaces
Drizzle's esbuild dependencies with 0.28.2 and supplies JavaScript TypeScript
6.0.3 only to the migration package. Isolated production packaging excludes all
three flagged binaries and passes the extended offline smoke check, including
compiler transpilation and an unchanged-schema Drizzle migration diff. A rebuilt
image scan and real database migration tests are still required.


### CMS follow-up acceptance — September 8, 2026

Operator rebuild: 376.3 seconds total, dependency installation 137.5s, API-client
build 25.3s, production packaging 106.8s, node_modules copy 20.4s and export
38.3s. Caches differ from the previous run, so this is not a controlled speedup.
Extended offline migration smoke passed. Trivy policy then reported one MEDIUM
Payload finding, zero blockers and zero exceptions. See [security review](../security.md#september-8-verification-update).
Database migration execution still requires CI/staging acceptance.

The [dependency audit](dependency-audit-2026-09-08.md) tracks remaining Python,
JavaScript and uv image/CI alignment work. Live OAuth is not configured fully;
synthetic OAuth unit tests do not establish provider integration acceptance.


### API framework host regression — September 8, 2026

MARCUS100 ran `uv run --frozen --package fast-back pytest -x -q` with localhost
PostgreSQL/Redis and the test database bootstrap: 306 passed, 68 warnings in
297.14 seconds. FastAPI 0.141.1 / Starlette 1.6.0 host regression acceptance is
complete. Production image smoke/scan and CI/staging deployment remain pending.
