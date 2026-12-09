"""Integration event receipts (#2886, ADR-0078, ADR-0079 decision 6).

Additive. Creates ``platform.integration_event_receipt``: one row per event a
consumer has handled, so an event that arrives again is skipped
(``src/integration_events.py``). Rows hold no personal data.

Revision ID: eventreceipts20261207
Revises: mergephoneticketing20261207
"""

import sqlalchemy as sa

from alembic import op

revision = "eventreceipts20261207"
down_revision = "mergephoneticketing20261207"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "integration_event_receipt",
        sa.Column("consumer", sa.String(80), nullable=False),
        sa.Column("event_id", sa.Uuid(), nullable=False),
        sa.Column("event", sa.String(120), nullable=False),
        sa.Column("received_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint(
            "consumer", "event_id", name=op.f("integration_event_receipt_pkey")
        ),
        schema="platform",
    )


def downgrade() -> None:
    op.drop_table("integration_event_receipt", schema="platform")
