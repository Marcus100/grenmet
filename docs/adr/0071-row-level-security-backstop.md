# ADR-0071: Row-level security as a backstop for business data

## Status

Proposed 2 December 2026 (issue #2194, tracking #2200; owner checklist #2341).
Steps 1 and 2 (this record and a tests-only pilot on the Bookings customer and
client-notes tables) go ahead on the owner's comment on #2194. Step 3, switching
row-level security on in staging and then in production, is an owner decision:
it waits for the owner to accept this record, and nothing in production changes
before then.

## Context

Tenant isolation is application code today. Every service filters by
`organisation_id` (a business is an organisation, ADR-0022), and one forgotten
filter would show one business's clients to another. Supabase builds on Postgres
row-level security, where the database can refuse another tenant's rows when the
query forgets to ask (qualifications under Decision 10). We want that as a second line of defence, not as a
replacement for the filters.

Constraints:

- The API and the worker share one async engine and connection pool per process
  (`src/database.py`, `DB_POOL_SIZE` + `DB_MAX_OVERFLOW`). A connection serves many
  requests and many businesses over its life.
- `get_db` (`src/dependencies.py`) yields one `AsyncSession` per request. Routers
  commit; some go on reading after the commit, in a new transaction.
- The worker opens its own sessions from `async_session_factory` and sweeps every
  business (reminders, expiry, outbox handlers).
- Some public flows start from a token that names a booking, not a business: the
  manage link, the calendar feed, payment webhooks.
- Separate domain databases (ADR-0003) have their own engines and are not reached
  through `get_db`.

## Evidence

- **Facts:**
  - No table has row-level security or a policy: no `ENABLE ROW LEVEL SECURITY` or
    `CREATE POLICY` in `apps/api/fastapi/alembic/versions` before this record. High.
  - Production and staging run the API and worker as the runtime login created by
    `infra/postgres/grant-api-runtime.sh`: `NOSUPERUSER NOBYPASSRLS`, refused if it
    owns any database or schema. Migrations run as the owner. So policies would
    apply to the runtime login and not to migrations. High.
  - The API tests connect as `POSTGRES_USER` (`app` in `.github/workflows/ci-api.yml`
    and `scripts/agents/test-db.sh`), which the Postgres image creates as a
    superuser. Superusers and `BYPASSRLS` roles skip every
    policy, and a table owner skips them unless the table is `FORCE`d (PostgreSQL
    documentation, "Row Security Policies"). High.
  - `set_config(name, value, true)` is `SET LOCAL`: the value ends with the
    transaction. A plain `SET` lasts for the connection, so on a pooled connection
    it reaches the next request. High.
  - `current_setting(name, true)` returns NULL when the setting was never set on
    the connection, and an empty string after a transaction-local value has lapsed.
    Neither equals an organisation id. High.
  - A policy that calls `current_setting` directly is evaluated per row; wrapped in
    a sub-select, `(SELECT current_setting(...))`, Postgres plans it once per
    statement (an InitPlan). Supabase's advisor lint 0003 checks for exactly this.
    High.
  - `CREATE POLICY` has no effect until `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`;
    enabling and disabling are catalogue changes that take effect at once. High.
- **Interpretation:**
  - Best practice: tenant per transaction, fail closed, sub-select in the policy,
    indexed tenant column, application filters kept, an explicit and audited way
    past the policy for work that is cross-tenant by design.
  - Heuristic: a table-level switch cannot be gated by an application setting.
    Once a table has row-level security on, the runtime login is filtered whatever
    the code does. So "behind a setting" means: the code that sets the tenant is
    behind a setting, and the table switch is a separate, later migration.
  - The bypass is a backstop against a missing filter, not against SQL injection:
    injected SQL could change the settings too. Parameterised queries remain the
    defence there.
- **Uncertainty:**
  - Every path that touches a table must set a tenant or the bypass before that
    table is switched on, or it reads nothing. The list for the pilot tables is in
    decision 9; a later table needs its own list. Medium.
  - Cost per request: one extra `SELECT set_config(...)` round trip per
    transaction on organisation routes. Expected to be well under a millisecond on
    the same host; to be measured on staging in step 3. Medium.

## Options considered

1. **Application filters only (today).** Simple; one missed filter leaks data.
2. **Row-level security with the tenant set per transaction from the request
   session (chosen).** One policy shape for every tenant table; no change to the
   pool; the database refuses another tenant's rows.
3. **Tenant set once per connection (on connect or checkout, `SET` or a pool
   event).** Fewer round trips, but a pooled connection carries the last tenant
   into the next request unless a reset always runs; a crashed request skips the
   reset. Rejected.
4. **A database role or pool per tenant.** Strong isolation, but the pool grows
   with every business and the worker still needs a way across. Rejected.
5. **A schema or database per tenant.** Migrations, backups and reports multiply
   per business. Rejected.
6. **A separate `BYPASSRLS` login for the worker instead of a bypass setting.**
   Stronger for the worker (the API login could then never run a sweep as a
   bypass), but a second login, pool and secret. It moves only the worker: the
   public token lookup still needs an API-side mechanism (keep the API bypass
   policy, or a `SECURITY DEFINER` lookup function that returns the minimal row).
   It does not stop tenant spoofing: a bug or injected SQL on the API login can still
   set `app.organisation_id`. It is bypass hardening only. Kept as the hardening step
   after step 3, not needed for the pilot.

## Decision

### 1. Tenant setting

The tenant is the organisation: the transaction setting `app.organisation_id`
holds its id (the issue's `app.business_id`; every tenant column is called
`organisation_id`). The bypass setting is `app.rls_bypass`, `on` or empty.

### 2. Set per transaction, never per connection

`src/rls.py` owns both settings:

- `set_tenant(session, organisation_id)` stores the organisation in
  `session.info` and runs `set_config('app.organisation_id', :id, true)` in the
  open transaction.
- An `after_begin` listener on `Session` applies the stored values to every
  transaction the session starts, so a router that commits and reads again keeps
  its tenant.
- Never `SET` without `LOCAL`, never a connect or checkout hook. Commit and
  rollback end the setting in Postgres, so nothing reaches another request.

In Bookings, every organisation dependency alias is wrapped by
`bookings.tenancy.with_tenant`, which sets the tenant once the caller's
organisation is resolved. The public create flow sets it from the slug's profile.

### 3. Policies fail closed and read the setting once

Every tenant table gets two permissive policies, `TO PUBLIC`: they apply to every role that is not exempt from row-level
security (the table owner, superusers and `BYPASSRLS` roles are exempt), not to one
named runtime login:

```sql
CREATE POLICY tenant_isolation ON <table> AS PERMISSIVE FOR ALL TO PUBLIC
  USING (organisation_id = (SELECT NULLIF(current_setting('app.organisation_id', true), '')))
  WITH CHECK (organisation_id = (SELECT NULLIF(current_setting('app.organisation_id', true), '')));
CREATE POLICY audited_bypass ON <table> AS PERMISSIVE FOR ALL TO PUBLIC
  USING ((SELECT current_setting('app.rls_bypass', true)) = 'on')
  WITH CHECK ((SELECT current_setting('app.rls_bypass', true)) = 'on');
```

With neither setting, no row is visible and no row can be written. No `FORCE`: the
owner (migrations, the recovery drill) keeps full access.

### 4. Application filters stay

Services keep `WHERE organisation_id = :id`. A row the policy hides answers like a
row the filter excludes (404 or an empty list), so the backstop changes no
contract.

### 5. An explicit, audited bypass

`rls.bypass(session, reason)` is the only way past a policy. `reason` is a closed
`BypassReason` (`worker`, `public_token`, `webhook`, `admin`); adding one is a
reviewed change. Every use is logged with its reason. Rules:

- Worker jobs that sweep every business run inside `bypass(WORKER)` (the pilot
  wires the booking reminder jobs).
- A public token flow bypasses only for the lookup, then sets the found booking's
  organisation as tenant (`public.load_by_token`). A flow that knows the business
  from the start (the slug) sets the tenant and never bypasses.
- Signed webhooks and Barrels staff screens that list across businesses use
  `WEBHOOK` and `ADMIN` when their tables join.
- Later hardening (option 6): move the worker to its own `BYPASSRLS` login and drop
  `audited_bypass` for the API login.

### 6. Indexes

Every tenant column is indexed, alone or leading a composite index.
`bookings.customer.organisation_id` already is; the pilot adds
`customer_note_version_organisation_id_idx` (in the same transaction as the
policies: the table is days old and small). A large table builds its index
concurrently, in its own migration step.

### 7. Separate domain databases

The separate databases (weather products, weather watch, eRegister, janitorial,
transport, CMS) are out of scope: they hold GMS and GAA operational data with no
business tenant, and their engines do not go through `get_db`. If one gains
tenants, it uses the same pattern on its own engine.

### 8. Tests

Tests connect as a superuser, which skips policies, so row-level security tests:

- create a role like the runtime login (`NOLOGIN NOSUPERUSER NOBYPASSRLS`, granted
  the same table privileges) and switch to it per transaction with
  `SET LOCAL ROLE`;
- enable row-level security on the tables under test in their own database;
- prove that another business's rows are invisible and unwritable even with the
  application filter removed (a raw query), that no tenant means no rows, that a
  setting never survives into the next transaction, and that the worker and public
  token paths still work through the bypass.

### 9. Staged rollout

1. **This record.**
2. **Tests-only pilot** (#2194): policies on `bookings.customer` and
   `bookings.customer_note_version`, created but not enabled; the tenant wiring
   behind `DB_RLS_TENANT_CONTEXT_ENABLED` (default false); the tests above. No change in
   any environment.
3. **Owner decision: staging, then production.** Before it, every remaining path
   that touches the pilot tables sets a tenant or a bypass:
   - `GET /bookings/me/bookings` and `/me/businesses/{slug}/choices` read across
     businesses for one account (a bypass or a policy keyed to the account);
   - the contact merge and erasure hooks (`bookings/models.py`,
     `contacts/references.py`, `contacts/erasure_backfill.py`);
   - the deposit outbox handler and expiry job (`deposits.py`), the calendar feed
     (`calendar_feed.py`), the Acuity import and the Babydoll seed.
   Then: forward `DB_RLS_TENANT_CONTEXT_ENABLED=true` to the API and worker on staging, a
   migration that enables row-level security on the two tables, a staging soak,
   then production the same way.
4. **More tables:** commerce, payments, rewards, then HR, each with its own path
   list and tests.

**Rollback:** `ALTER TABLE ... DISABLE ROW LEVEL SECURITY` is instant. Turning the
setting off while a table is enabled does not roll back: with no tenant set, the
policies hide every row.

`DISABLE ROW LEVEL SECURITY` takes an `ACCESS EXCLUSIVE` lock and can wait behind a
long transaction, and every query on the table then queues behind the waiting
statement. The rollback runs with a bounded `lock_timeout` (the value is an
operator choice, set in the runbook, not fixed here). Before retrying after a
timeout, find the blockers (`pg_stat_activity` joined to `pg_locks`, or
`pg_blocking_pids(<pid>)`), let a short one finish or end a stuck one with
`pg_cancel_backend` (then `pg_terminate_backend` if it ignores that), and run the
statement again.

### 10. What this does and does not protect (qualifications)

- It stops a query that forgets its tenant filter, for the runtime login only. It
  is not a defence against SQL injection or a bug that sets `app.rls_bypass` or
  `app.organisation_id` itself: injected SQL can change the settings. App-level
  audit of bypass use cannot stop that either. Option 6 (a separate `BYPASSRLS`
  login for the worker, no bypass policy for the API login) is the real fix.
- Superusers, `BYPASSRLS` roles and the table owner skip the policies.
- **Which environments enforce it.** Production and staging connect the API,
  worker and outbox as `app_runtime` (`FASTAPI_DB_USER` in
  `infra/docker/production.env` and `staging.env`, used by the api and worker
  services in `infra/docker/docker-compose.deploy.yml`; created `NOSUPERUSER ...
  NOBYPASSRLS` by `infra/postgres/grant-api-runtime.sh`, which refuses a runtime
  login equal to `POSTGRES_USER`). Local development, the devcontainer and CI
  connect as `POSTGRES_USER`, a superuser, and do not enforce anything.
- **Startup check.** When `DB_RLS_TENANT_CONTEXT_ENABLED` is on, startup runs
  `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user` and
  checks table ownership of the pilot tables; if the login is a superuser, has
  `BYPASSRLS` or owns a pilot table it logs an error (and refuses to start where
  `ENVIRONMENT` is staging or production), because the backstop would silently
  do nothing.
  The check looks at `current_user` only: `SET ROLE` or membership in a
  `BYPASSRLS` role is an edge case it does not cover. After step 3, add a check
  with `pg_has_role(current_user, <role>, 'USAGE')` over `BYPASSRLS` and owner
  roles, and a `pg_class` query that `relrowsecurity` is true (and
  `relforcerowsecurity` as decided) on every pilot table.

### 11. Bypass specification

- `bypass` restores `app.rls_bypass` to its previous value and clears the value in
  `session.info` on every exit, including an exception. A bypass set inside a
  rolled-back savepoint reverts with it, which fails closed.
- Open step 3 choice, hardening the bypass. Replacing the literal `on` with another
  value held in a database-level setting is NOT sound: such a setting is only a
  default, any session can `SET` a custom `app.*` setting (they are not
  privileged), and the runtime login can read it with `SHOW` or
  `current_setting`. A bug or injected SQL can therefore read and override both the
  value and the bypass. A different literal only stops copy-pasted injected SQL and
  is not a boundary. The sound alternatives are a `BYPASSRLS` worker login
  (option 6) or a bypass check through a `SECURITY DEFINER` function that the API
  login cannot call. The pilot uses `on`; the choice stays open for step 3.
- The public token flow bypasses for the lookup only, selecting by token alone and
  returning a minimal row (organisation id and booking id), then leaves the
  bypass and sets the found booking's organisation as tenant. Both are never live
  together. The route is unauthenticated, so the bypassed read must not return
  anything the caller could not already use with the token.
- `set_tenant` called twice replaces the tenant; it does not error. Work that spans
  two organisations (contact merge, Barrels admin screens) does each side in its
  own transaction with its own tenant, or uses `ADMIN` bypass with the reason
  logged; a single transaction never holds two tenants.
- Every bypass is logged, and recorded in the audit domain (an `rls_bypass` entry
  with reason, job name, organisation id when known and request id; no personal
  data) through the audit service on the caller's own session: no second
  connection. It is recorded once per worker job and once per successful public
  lookup (a junk token writes nothing; a tampered signed link is refused before
  any bypass). **Auditing is best effort, not a guarantee:** the row commits with
  the caller's transaction, so a read-only request that never commits (the public
  GET) leaves only the log line, and a failed audit write fails the transaction.
  Owner decision below.
- A bypass cannot start inside a savepoint (`begin_nested`): rolling the savepoint
  back could undo the reset and leave the bypass on in Postgres while the session
  believes it ended. `bypass` raises if entered in one. An error inside a bypass
  resets it (or, when the transaction is aborted or the task cancelled, the
  rollback clears the transaction-local setting); a cleanup error never replaces
  the original exception.
- With the flag off the code is a no-op: the `after_begin` listener is registered
  (importing `database.py` registers it) but returns before any query, so a
  transaction issues no extra statement; a test asserts it.
- Listener tests under async: autobegin on first use, commit then re-read in a new
  transaction, and `session.refresh` after a commit, each asserting the tenant
  setting is present in the new transaction.

### 12. Failure modes

Reads of a hidden row return nothing. Writes are different: an INSERT or UPDATE
that violates `WITH CHECK` raises `new row violates row-level security policy`
(SQLSTATE 42501). In the API that is a 500; in the worker and outbox it is a failed
job that retries and could loop. Handlers on enabled tables must run with a tenant
or a bypass. The pilot tests assert this write failure and its error, and the
worker path tests assert a job without context fails once and is not retried
forever.

### 13. Performance

Two permissive policies are OR'd, so the policy expression cannot drive an index
scan. The application's own `WHERE organisation_id = :id` uses the tenant index and
the policy is a per-row filter on top. Step 3 requires `EXPLAIN (ANALYZE)` on the
pilot tables' main queries with the policies on, and a measured per-transaction
cost of `set_config`.

### 14. Step 3 gates (the owner sees these before accepting)

**The pilot PR (#2194 step 2) must not be deployed with the flag on.** Only the
tenant wiring and unswitched policies ship; the path inventory is not complete, so
turning the flag on, or enabling the tables, is blocked until these gates pass:

- [ ] path inventory complete (item 4 below). Known readers of
  `bookings.customer` and `bookings.customer_note_version` that use no tenant or
  bypass today and would see no rows once the tables are enabled:
  `src/bookings/claims.py`, `calendar_feed.py`, `acuity_import.py`,
  `waitlist.py`, the `deposit_payments.py` webhook paths,
  `contacts/erasure_backfill.py`, and the `public.py` flows other than
  `create_booking` and `load_by_token`. The bypass-list test passing does not
  cover them;
- [ ] the NOBYPASSRLS CI job (item 3) is a required check;
- [ ] a soak of the wiring with the tables not enabled (item 1);
- [ ] EXPLAIN evidence and the startup check (item 5).


1. **Expand then contract.** Release A ships the tenant wiring with
   `DB_RLS_TENANT_CONTEXT_ENABLED=true` and the tables not yet enabled; soak on
   staging and production. Only then release B ships the enabling migration
   (`ENABLE ROW LEVEL SECURITY`). The flag name says "tenant context", not
   "RLS": turning it off is not a rollback, because with a table enabled and no
   tenant set every row is hidden.
2. **Rollback.** The enabling migration's downgrade is
   `ALTER TABLE ... DISABLE ROW LEVEL SECURITY`. It is not backward-compatible with
   the previous app version: an image older than release A on an enabled table
   reads nothing. Rolling the image back below release A (the automatic rollback
   switched on 2 December can do this) must run that downgrade first; the release
   runbook and the rollback script get that step before step 3 ships.
3. **A CI job as the runtime role.** The test suite runs as a superuser and skips
   every policy. Before step 3, a CI job runs the whole Bookings and contacts
   suites with the app connected as a `NOBYPASSRLS` non-owner role and row-level
   security enabled on the pilot tables. Pilot design: the tests in
   `tests/bookings/test_row_level_security.py` already switch the policies on and act
   as such a role; the job runs the same way for the whole suites, by setting
   `POSTGRES_USER` to a non-owner `NOBYPASSRLS` login that the migration owner has
   granted the runtime privileges (as `infra/postgres/grant-api-runtime.sh` does) and
   enabling row-level security on the pilot tables before the run. A new workflow
   under `.github` is owner-merge, so it ships as its own change, not in the pilot PR.
4. **Complete path inventory** for each pilot table, beyond the list in decision 9:
   `bookings/references.py`, `acuity_import.py` and `seed.py` (each opens
   `async_session_factory` outside the request dependency); the roughly 78 session
   sites in `worker/main.py`; account deletion and erasure in auth (they reach
   customers through contacts); list, report, CSV and analytics queries that join
   the pilot tables; backup and restore drills (they run as the owner or through
   `pg_dump`, so they skip the policies; confirmed per drill). A guard test greps
   that every `async_session_factory()` use outside `get_db` names a tenant or a
   `BypassReason`.
5. `EXPLAIN` evidence (decision 13) and the startup check (decision 10).

## Owner decisions

1. Accept step 3 (staging then production) and its gates above.
2. Whether bypass events are written to the audit domain (recommended) or only
   logged.
3. Whether the worker needs a separate `BYPASSRLS` login (option 6) before
   production.
4. Which `me` routes (`/me/bookings`, `/me/businesses/{slug}/choices`) get
   account-keyed policies and which use the bypass.
5. The flag name `DB_RLS_TENANT_CONTEXT_ENABLED` and the required downgrade.

## Consequences

- A forgotten filter on an enabled table returns nothing instead of another
  business's rows.
- Every path that touches an enabled table must set a tenant or name a bypass;
  forgetting is a visible failure (empty results) rather than a silent leak. Step 3
  needs a path inventory per table.
- One extra round trip per transaction (decision 13) on organisation routes while the setting is
  on.
- Tests of tenant isolation need the role switch; tests that connect as the
  superuser keep seeing everything.
- Forbidden: session-level `SET` of the tenant, connect or checkout hooks for it,
  `FORCE ROW LEVEL SECURITY` without a new record, and a bypass without a
  `BypassReason`.
