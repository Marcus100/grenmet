"""Record which release last migrated the database, so an older image can trust it.

Readiness (``/utils/ready/``) and prestart need to know whether a database
whose revision this image does not recognise was migrated by a *newer* release
(safe: migrations are additive) or is a wrong or half-applied stamp (not safe).
An image cannot know revisions written after it was built, so each release
records its own lineage once its prestart has migrated
(``src/operations/schema_release.py``):

- ``public.schema_release_head``: the heads of the release that last migrated,
  replaced on each prestart;
- ``public.schema_known_revision``: every revision any migrating release has
  shipped, append-only;
- ``public.schema_contract_floor``: the ``expand_revision`` of every contract
  migration any migrating release has shipped, append-only. An image that does
  not know one of them predates an expand whose contract may have dropped what
  it reads, so it is never treated as compatible.

Only the migration role writes them: the runtime role's write privileges,
granted by default privileges at creation, are revoked here and again by
``infra/postgres/grant-api-runtime.sh``. Additive: three new tables; the
downgrade drops them.

Revision ID: schemarelease20261128
Revises: bookingnoteversions20261129
"""

import sqlalchemy as sa

from alembic import op

revision = "schemarelease20261128"
down_revision = "bookingnoteversions20261129"
branch_labels = None
depends_on = None

_TABLES = ("schema_release_head", "schema_known_revision", "schema_contract_floor")


def upgrade() -> None:
    for table in _TABLES:
        op.create_table(
            table,
            sa.Column("revision", sa.String(64), primary_key=True),
            schema="public",
        )
    # The table names are written out (no string building): the same three as _TABLES.
    # Default privileges grant the runtime role SELECT, INSERT, UPDATE and DELETE
    # (infra/postgres/grant-api-runtime.sh); the writes are revoked, reads stay.
    op.execute(
        """
        DO $$
        DECLARE r record;
        BEGIN
          FOR r IN
            SELECT DISTINCT grantee, table_name
            FROM information_schema.role_table_grants
            WHERE table_schema = 'public'
              AND table_name IN (
                'schema_release_head', 'schema_known_revision', 'schema_contract_floor'
              )
              AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
              AND grantee <> current_user
          LOOP
            EXECUTE format(
              'REVOKE INSERT, UPDATE, DELETE ON public.%I FROM %s',
              r.table_name,
              CASE WHEN r.grantee = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(r.grantee) END
            );
          END LOOP;
        END $$;
        """
    )


def downgrade() -> None:
    for table in reversed(_TABLES):
        op.drop_table(table, schema="public")
