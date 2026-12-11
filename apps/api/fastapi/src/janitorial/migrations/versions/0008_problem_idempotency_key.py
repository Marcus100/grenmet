"""A cleaner's problem report carries the phone outbox's idempotency key (#2893).

Additive: one nullable column and a partial unique index, so a retry after a
lost reply answers with the original report instead of filing a second one.
"""

from alembic import op

revision = "janitorial_0008"
down_revision = "janitorial_0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(  # migration-safety: nullable column, no default, index on a small table
        """
        ALTER TABLE problems ADD COLUMN idempotency_key TEXT;
        CREATE UNIQUE INDEX problems_staff_key_idx
          ON problems (reported_by_staff_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;
    """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP INDEX IF EXISTS problems_staff_key_idx;
        ALTER TABLE problems DROP COLUMN IF EXISTS idempotency_key;
    """
    )
