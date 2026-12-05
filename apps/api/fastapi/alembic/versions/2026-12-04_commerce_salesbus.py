"""Salesbus MVP: van routes, stops, runs and stop visits (ADR-0063, #2669).

Additive only: five new tables in the ``commerce`` schema, each with
``organisation_id`` (cascade on organisation erasure). No existing table or row
is changed.

Revision ID: commercesalesbus20261204
Revises: appconnections20261204
"""

import sqlalchemy as sa

from alembic import op

revision = "commercesalesbus20261204"
down_revision = "appconnections20261204"
branch_labels = None
depends_on = None

SCHEMA = "commerce"


def upgrade() -> None:
    op.create_table(
        "salesbus_route",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["user.id"],
            name=op.f("salesbus_route_created_by_fkey"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("salesbus_route_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("salesbus_route_pkey")),
        sa.UniqueConstraint(
            "organisation_id", "name", name=op.f("salesbus_route_organisation_id_key")
        ),
        schema=SCHEMA,
    )
    op.create_table(
        "salesbus_route_stop",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("route_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(length=120), nullable=False),
        sa.Column("contact_id", sa.String(length=100), nullable=True),
        sa.CheckConstraint(
            "position >= 1", name=op.f("salesbus_route_stop_position_range_check")
        ),
        sa.ForeignKeyConstraint(
            ["contact_id"],
            ["org.contact.id"],
            name=op.f("salesbus_route_stop_contact_id_fkey"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("salesbus_route_stop_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["route_id"],
            [f"{SCHEMA}.salesbus_route.id"],
            name=op.f("salesbus_route_stop_route_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("salesbus_route_stop_pkey")),
        sa.UniqueConstraint(
            "route_id", "position", name=op.f("salesbus_route_stop_route_id_key")
        ),
        schema=SCHEMA,
    )
    op.create_table(
        "salesbus_run",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("route_id", sa.Uuid(), nullable=False),
        sa.Column("run_date", sa.Date(), nullable=False),
        sa.Column("driver_user_id", sa.Uuid(), nullable=True),
        sa.Column("started_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["driver_user_id"],
            ["user.id"],
            name=op.f("salesbus_run_driver_user_id_fkey"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("salesbus_run_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["route_id"],
            [f"{SCHEMA}.salesbus_route.id"],
            name=op.f("salesbus_run_route_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("salesbus_run_pkey")),
        sa.UniqueConstraint(
            "route_id", "run_date", name=op.f("salesbus_run_route_id_key")
        ),
        schema=SCHEMA,
    )
    op.create_table(
        "salesbus_visit",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("stop_id", sa.Uuid(), nullable=False),
        sa.Column("outcome", sa.String(length=20), nullable=False),
        sa.Column("arrived_at", sa.DateTime(), nullable=False),
        sa.Column("cash_collected_minor", sa.BigInteger(), nullable=True),
        sa.Column("note", sa.String(length=500), nullable=True),
        sa.Column("skip_reason", sa.String(length=200), nullable=True),
        sa.Column("request_hash", sa.String(length=64), nullable=False),
        sa.Column("recorded_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "outcome IN ('visited', 'skipped')",
            name=op.f("salesbus_visit_outcome_values_check"),
        ),
        sa.CheckConstraint(
            "cash_collected_minor IS NULL OR "
            "(cash_collected_minor >= 0 AND cash_collected_minor <= 10000000000)",
            name=op.f("salesbus_visit_cash_collected_range_check"),
        ),
        sa.CheckConstraint(
            "(outcome = 'skipped') = (skip_reason IS NOT NULL)",
            name=op.f("salesbus_visit_skip_reason_when_skipped_check"),
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("salesbus_visit_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["recorded_by"],
            ["user.id"],
            name=op.f("salesbus_visit_recorded_by_fkey"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["run_id"],
            [f"{SCHEMA}.salesbus_run.id"],
            name=op.f("salesbus_visit_run_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["stop_id"],
            [f"{SCHEMA}.salesbus_route_stop.id"],
            name=op.f("salesbus_visit_stop_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("salesbus_visit_pkey")),
        sa.UniqueConstraint(
            "run_id", "stop_id", name=op.f("salesbus_visit_run_id_key")
        ),
        schema=SCHEMA,
    )
    op.create_table(
        "salesbus_visit_line",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("visit_id", sa.Uuid(), nullable=False),
        sa.Column("line_number", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("unit_id", sa.Uuid(), nullable=True),
        sa.Column("units_per_unit", sa.Integer(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("unit_price_minor", sa.BigInteger(), nullable=False),
        sa.CheckConstraint(
            "quantity >= 1 AND quantity <= 100000",
            name=op.f("salesbus_visit_line_quantity_range_check"),
        ),
        sa.CheckConstraint(
            "unit_price_minor >= 0 AND unit_price_minor <= 10000000000",
            name=op.f("salesbus_visit_line_unit_price_range_check"),
        ),
        sa.CheckConstraint(
            "units_per_unit >= 1",
            name=op.f("salesbus_visit_line_units_per_unit_range_check"),
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("salesbus_visit_line_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["product_id"],
            [f"{SCHEMA}.product.id"],
            name=op.f("salesbus_visit_line_product_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["unit_id"],
            [f"{SCHEMA}.product_unit.id"],
            name=op.f("salesbus_visit_line_unit_id_fkey"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["visit_id"],
            [f"{SCHEMA}.salesbus_visit.id"],
            name=op.f("salesbus_visit_line_visit_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("salesbus_visit_line_pkey")),
        sa.UniqueConstraint(
            "visit_id", "line_number", name=op.f("salesbus_visit_line_visit_id_key")
        ),
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_route_organisation_id_idx"),
        "salesbus_route",
        ["organisation_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_route_stop_organisation_id_idx"),
        "salesbus_route_stop",
        ["organisation_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_route_stop_route_id_idx"),
        "salesbus_route_stop",
        ["route_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_route_stop_contact_id_idx"),
        "salesbus_route_stop",
        ["contact_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_run_organisation_id_idx"),
        "salesbus_run",
        ["organisation_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_run_route_id_idx"),
        "salesbus_run",
        ["route_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_run_driver_user_id_idx"),
        "salesbus_run",
        ["driver_user_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_visit_organisation_id_idx"),
        "salesbus_visit",
        ["organisation_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_visit_run_id_idx"),
        "salesbus_visit",
        ["run_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_visit_stop_id_idx"),
        "salesbus_visit",
        ["stop_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_visit_line_organisation_id_idx"),
        "salesbus_visit_line",
        ["organisation_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_visit_line_visit_id_idx"),
        "salesbus_visit_line",
        ["visit_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_salesbus_visit_line_product_id_idx"),
        "salesbus_visit_line",
        ["product_id"],
        unique=False,
        schema=SCHEMA,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("commerce_salesbus_visit_line_organisation_id_idx"),
        table_name="salesbus_visit_line",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_visit_line_visit_id_idx"),
        table_name="salesbus_visit_line",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_visit_line_product_id_idx"),
        table_name="salesbus_visit_line",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_visit_organisation_id_idx"),
        table_name="salesbus_visit",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_visit_run_id_idx"),
        table_name="salesbus_visit",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_visit_stop_id_idx"),
        table_name="salesbus_visit",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_run_organisation_id_idx"),
        table_name="salesbus_run",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_run_route_id_idx"),
        table_name="salesbus_run",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_run_driver_user_id_idx"),
        table_name="salesbus_run",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_route_stop_organisation_id_idx"),
        table_name="salesbus_route_stop",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_route_stop_route_id_idx"),
        table_name="salesbus_route_stop",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_route_stop_contact_id_idx"),
        table_name="salesbus_route_stop",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_salesbus_route_organisation_id_idx"),
        table_name="salesbus_route",
        schema=SCHEMA,
    )
    op.drop_table("salesbus_visit_line", schema=SCHEMA)
    op.drop_table("salesbus_visit", schema=SCHEMA)
    op.drop_table("salesbus_run", schema=SCHEMA)
    op.drop_table("salesbus_route_stop", schema=SCHEMA)
    op.drop_table("salesbus_route", schema=SCHEMA)
