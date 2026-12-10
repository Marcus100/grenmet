"""One contractor per organisation (#2926 slice 1).

Additive. ``contractors.organisation_id`` (added in 0004) is empty for every
contractor until a route sets it, and a unique index ignores empty values, so
existing rows cannot violate it. The index makes the one-contractor-per-organisation
rule hold under concurrent links.
"""

from alembic import op

revision = "janitorial_0005"
down_revision = "janitorial_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "CREATE UNIQUE INDEX contractors_organisation_id_key "
        "ON contractors (organisation_id) WHERE organisation_id IS NOT NULL"
    )  # migration-safety: tiny table, the column has never been set


def downgrade() -> None:
    # Only the index goes; the links stay (they are data, the index is a rule).
    op.execute("DROP INDEX IF EXISTS contractors_organisation_id_key")
