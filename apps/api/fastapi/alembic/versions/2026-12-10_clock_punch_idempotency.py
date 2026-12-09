"""Idempotency key, device time and location accuracy on phone clock punches (#3309).

Additive only: three nullable columns on ``hr.clock_punch`` and a partial unique
index on (user_id, idempotency_key) where a key is present. Existing rows and
callers that send no key are untouched. Keys are cleared after a bounded window by
the clock service, so the index only guards recent replays. Downgrade drops them.

Revision ID: clockidem20261210
Revises: passkeys20261208
"""

import sqlalchemy as sa

from alembic import op

revision = "clockidem20261210"
down_revision = "passkeys20261208"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "clock_punch",
        sa.Column("idempotency_key", sa.String(length=100), nullable=True),
        schema="hr",
    )
    op.add_column(
        "clock_punch",
        sa.Column("device_time", sa.DateTime(), nullable=True),
        schema="hr",
    )
    op.add_column(
        "clock_punch",
        sa.Column("location_accuracy_m", sa.Float(), nullable=True),
        schema="hr",
    )
    with op.get_context().autocommit_block():
        op.create_index(
            "uq_hr_clock_punch_user_idempotency_key",
            "clock_punch",
            ["user_id", "idempotency_key"],
            unique=True,
            schema="hr",
            postgresql_where=sa.text("idempotency_key IS NOT NULL"),
            postgresql_concurrently=True,
            if_not_exists=True,
        )


def downgrade() -> None:
    op.drop_index(
        "uq_hr_clock_punch_user_idempotency_key",
        table_name="clock_punch",
        schema="hr",
    )
    op.drop_column("clock_punch", "location_accuracy_m", schema="hr")
    op.drop_column("clock_punch", "device_time", schema="hr")
    op.drop_column("clock_punch", "idempotency_key", schema="hr")
