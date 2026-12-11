"""Aviation met: amend an issued warning (#2884).

Additive: ``warning.supersedes_id`` (the issued warning an amendment replaces), the
``superseded`` status, a check that a warning does not supersede itself, and a
partial unique index so an issued warning has at most one open amendment (a draft
or checked warning). Existing rows are untouched.

Revision ID: aviationmetamend20261210
Revises: capcancelexpire20261210
"""

import sqlalchemy as sa

from alembic import op

revision = "aviationmetamend20261210"
down_revision = "capcancelexpire20261210"
branch_labels = None
depends_on = None

SCHEMA = "aviationmet"
_OLD = "'draft', 'checked', 'issued', 'cancelled', 'expired'"
_NEW = "'draft', 'checked', 'issued', 'cancelled', 'expired', 'superseded'"


def _status_check(values: str) -> None:
    op.drop_constraint(
        op.f("warning_status_check"), "warning", schema=SCHEMA, type_="check"
    )
    op.create_check_constraint(
        op.f("warning_status_check"),
        "warning",
        f"status IN ({values})",
        schema=SCHEMA,
    )


def upgrade() -> None:
    op.add_column(
        "warning",
        sa.Column("supersedes_id", sa.String(100), nullable=True),
        schema=SCHEMA,
    )
    op.create_foreign_key(
        # migration-safety: the warning table is two days old and small; the new column is NULL in every row
        op.f("warning_supersedes_id_fkey"),
        "warning",
        "warning",
        ["supersedes_id"],
        ["id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
        ondelete="RESTRICT",
    )
    _status_check(_NEW)  # migration-safety: no destructive ops
    op.create_check_constraint(
        op.f("warning_supersedes_other_check"),
        "warning",
        "supersedes_id IS NULL OR supersedes_id <> id",
        schema=SCHEMA,
    )
    op.create_index(
        # migration-safety: the warning table is two days old and small; the column is NULL in every row
        "warning_one_open_amendment",
        "warning",
        ["supersedes_id"],
        unique=True,
        schema=SCHEMA,
        postgresql_where=sa.text("status IN ('draft', 'checked')"),
    )


def downgrade() -> None:
    op.drop_index("warning_one_open_amendment", table_name="warning", schema=SCHEMA)
    op.drop_constraint(
        op.f("warning_supersedes_other_check"),
        "warning",
        schema=SCHEMA,
        type_="check",
    )
    # A superseded warning was issued; put it back before narrowing the check.
    op.execute(
        "UPDATE aviationmet.warning SET status = 'expired' WHERE status = 'superseded'"
    )
    _status_check(_OLD)
    op.drop_constraint(
        op.f("warning_supersedes_id_fkey"),
        "warning",
        schema=SCHEMA,
        type_="foreignkey",
    )
    op.drop_column("warning", "supersedes_id", schema=SCHEMA)
