# Weather database runtime role (#3420)

Owner: Barrels Grenada (platform). Domain: wxproducts (GMS operational data).

## What changed

The API connects to the weather database (`WXPRODUCTS_DB_NAME`) as `FASTAPI_DB_USER` (the same
non-owner login the main database already uses), not as the weather owner
(`WXPRODUCTS_DB_USER`). Prestart migrations keep the owner. A role that owns nothing cannot
`ALTER TABLE ... DISABLE TRIGGER` or drop a trigger, so the append-only guards on
`authored_product_revisions`, `aviation_draft_revisions` and `tropical_system_changes`
(migrations 0006, 0007) hold against SQL run through the API credential.

| Piece | Variable names (values are secrets, never committed) |
| --- | --- |
| Owner URL, prestart only | `WXPRODUCTS_DB_URL` (from `WXPRODUCTS_DB_USER`, `WXPRODUCTS_DB_PASSWORD`, `WXPRODUCTS_DB_NAME`) |
| Runtime URL, API only | `WXPRODUCTS_RUNTIME_DB_URL` (derived by `render-env.py` from `FASTAPI_DB_USER`, `FASTAPI_DB_PASSWORD`, `WXPRODUCTS_DB_NAME`) |

No new GitHub secret or variable is needed. `render-env.py` refuses a runtime login equal to
the weather owner.

`infra/postgres/grant-wxproducts-runtime.sh` runs in the `grants` phase of
`scripts/production/core.sh` (after migrations, before the API starts). It is additive and
idempotent: CONNECT, schema USAGE, SELECT/INSERT/UPDATE/DELETE on all tables, USAGE/SELECT on
sequences, default privileges for tables the owner creates later. It revokes
INSERT/UPDATE/DELETE/TRUNCATE on `alembic_version` and UPDATE/DELETE/TRUNCATE on the three
trail tables. It rejects a runtime role that is elevated, has memberships, or owns a database,
schema or relation, and never changes a password or an owner.

## Before the first deploy (owner, staging first, then production)

The deploy changes no ownership. Check that the weather objects are owned by the weather owner,
because default privileges follow the owner who creates future tables, and a Drizzle-era table
with another owner would not be covered. On the database container, as the administrator:

```sql
-- every row must show WXPRODUCTS_DB_USER (not the administrator, not FASTAPI_DB_USER)
SELECT n.nspname, c.relname, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') AND c.relkind IN ('r', 'S', 'v', 'm');
SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = :'weather_database';
```

If a row shows another owner, stop and tell the engineer; changing ownership is a manual,
reviewed step (`ALTER TABLE ... OWNER TO`) and is not done by the deploy. The weather migration
history already refuses to start on a mismatch.

## Rollout order

1. Staging deploys from `dev` on its normal schedule: migrations (owner) run, then the grants
   phase runs both grant scripts, then the API starts with the runtime URL.
2. Verify on staging (see below). Only then promote to production.
3. Production deploys the same way after the owner's approval.

The main-database grant job must run first (it creates the login); the deploy order already
does this.

## Verify

As the administrator on the database container, with the runtime login's own credentials
supplied by the owner (never paste them in a ticket):

- the API readiness probe for the weather domain answers ready and a forecast can be saved in
  the desk;
- as the runtime login, `ALTER TABLE authored_product_revisions DISABLE TRIGGER ALL` fails with
  `must be owner of table`;
- `\dp authored_product_revisions` shows no `d`/`w` for the runtime login.

Test: `scripts/production/wxproducts-runtime-role.integration.test.mjs` (needs PostgreSQL:
`STORAGE_TEST_POSTGRES_URL`, `RUNTIME_ROLE_TEST_REQUIRED=true`).

## Rollback

Revert the deploy commit, or point the API's `WXPRODUCTS_DATABASE_URL` back at
`WXPRODUCTS_DB_URL` in `docker-compose.deploy.yml` and redeploy. The extra grants are harmless
to leave in place. To remove them by hand: `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM
<runtime role>` in the weather database. Rolling back restores the weakness described above, so
note it on the issue.

## Out of scope

WxWatch, eRegister, janitorial and transport databases still run as their owners; each needs
the same step. The legacy `docker-compose.prod.yml` and `docker-compose.staging.yml` are not the
deploy path and are unchanged.
