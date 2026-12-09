"""eRegister send: a column that names refusals by design (#3030).

Additive. ``eregister_send.refused_by_policy`` is true for a hand-off refused by
design (the hour belongs to the automatic source, another station, a replaced
observation). The daily send monitoring role may not read ``detail``, so it
could not tell those from real failures; it can read this one column once the
owner grants it. Existing rows are backfilled from ``detail.policy``.

Revision ID: eregsendpolicy20261208
Revises: totplaststep20261207
"""

import sqlalchemy as sa

from alembic import op

revision = "eregsendpolicy20261208"
down_revision = "totplaststep20261207"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "eregister_send",
        sa.Column(
            "refused_by_policy",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    # migration-safety: only failed refusals carry detail.policy, a handful of rows
    op.execute(
        "UPDATE eregister_send SET refused_by_policy = true "
        "WHERE status = 'failed' AND (detail::jsonb ->> 'policy') = 'true'"
    )


def downgrade() -> None:
    op.drop_column("eregister_send", "refused_by_policy")
