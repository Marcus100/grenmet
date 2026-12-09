"""Scans exports built by the worker (#3061).

Additive only: a new table ``printix.scan_export``, one row per requested export. It
holds ids, a status, counts and the object-storage key of the finished file; no scan
data and no personal data. Downgrade drops the table.

Revision ID: scanexport20261209
Revises: eregsendpolicy20261208
"""

import sqlalchemy as sa

from alembic import op

revision = "scanexport20261209"
down_revision = "eregsendpolicy20261208"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "scan_export",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("event_id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("requested_by", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("failure", sa.String(length=20), nullable=True),
        sa.Column("object_key", sa.String(length=200), nullable=True),
        sa.Column("row_count", sa.Integer(), nullable=True),
        sa.Column("byte_size", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=True),
        sa.CheckConstraint(
            "status IN ('queued', 'building', 'ready', 'failed', 'expired')",
            name=op.f("scan_export_status_check"),
        ),
        sa.ForeignKeyConstraint(
            ["event_id"],
            ["printix.event.id"],
            name=op.f("scan_export_event_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("scan_export_pkey")),
        schema="printix",
    )
    op.create_index(
        "scan_export_status_idx",
        "scan_export",
        ["status", "created_at"],
        schema="printix",
    )
    op.create_index(
        "scan_export_event_id_idx", "scan_export", ["event_id"], schema="printix"
    )


def downgrade() -> None:
    op.drop_index(
        "scan_export_event_id_idx", table_name="scan_export", schema="printix"
    )
    op.drop_index("scan_export_status_idx", table_name="scan_export", schema="printix")
    op.drop_table("scan_export", schema="printix")
