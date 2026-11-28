"""Record which release last migrated the database, so an older image can trust it.

Readiness (``/utils/ready/``) needs to know whether a database whose revision
this image does not recognise was migrated by a *newer* release (safe: migrations
are additive) or is a wrong or half-applied stamp (not safe). An image cannot
know revisions written after it was built, so each release records its own
lineage when its prestart has migrated (``src/utils/schema_release.py``):

- ``public.schema_release_head``: the heads of the release that last migrated,
  replaced on each prestart;
- ``public.schema_known_revision``: every revision any migrating release has
  shipped, append-only.

An older image is ready when the database's revisions equal the recorded heads
and every one of its own heads is a known revision (the migrating release
descends from it). Additive: two new tables; the downgrade drops them.

Revision ID: schemarelease20261128
Revises: bookingpricevaries20261128
"""

import sqlalchemy as sa

from alembic import op

revision = "schemarelease20261128"
down_revision = "bookingpricevaries20261128"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "schema_release_head",
        sa.Column("revision", sa.String(64), primary_key=True),
        schema="public",
    )
    op.create_table(
        "schema_known_revision",
        sa.Column("revision", sa.String(64), primary_key=True),
        schema="public",
    )


def downgrade() -> None:
    op.drop_table("schema_known_revision", schema="public")
    op.drop_table("schema_release_head", schema="public")
