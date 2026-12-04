"""Commerce units, barcodes, favourites and VAT settings (ADR-0063, slice 1).

Additive only. Adds two columns to ``commerce.product`` (``zero_rated``,
``favourite_position``), and two tables: ``commerce.product_unit`` (a way of
counting a product with its own barcode, unique per organisation) and
``commerce.settings`` (VAT registration and rate per organisation). No data is
changed or deleted, and ``commerce.price`` is untouched.

Revision ID: commerceunits20261203
Revises: babydollsiteurl20261203
"""

import sqlalchemy as sa

from alembic import op

revision = "commerceunits20261203"
down_revision = "babydollsiteurl20261203"
branch_labels = None
depends_on = None

SCHEMA = "commerce"


def upgrade() -> None:
    op.add_column(
        "product",
        sa.Column(
            "zero_rated",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
        schema=SCHEMA,
    )
    op.add_column(
        "product",
        sa.Column("favourite_position", sa.Integer(), nullable=True),
        schema=SCHEMA,
    )
    op.create_check_constraint(
        op.f("product_favourite_position_range_check"),
        "product",
        "favourite_position IS NULL OR favourite_position >= 1",
        schema=SCHEMA,
    )

    op.create_table(
        "product_unit",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("units_per_unit", sa.Integer(), nullable=False),
        sa.Column("barcode", sa.String(length=32), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "units_per_unit >= 1 AND units_per_unit <= 1000000",
            name=op.f("product_unit_units_per_unit_range_check"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["user.id"],
            name=op.f("product_unit_created_by_fkey"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("product_unit_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["product_id"],
            [f"{SCHEMA}.product.id"],
            name=op.f("product_unit_product_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("product_unit_pkey")),
        sa.UniqueConstraint(
            "organisation_id",
            "barcode",
            name=op.f("product_unit_organisation_id_key"),
        ),
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_product_unit_organisation_id_idx"),
        "product_unit",
        ["organisation_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_product_unit_product_id_idx"),
        "product_unit",
        ["product_id"],
        unique=False,
        schema=SCHEMA,
    )

    op.create_table(
        "settings",
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column(
            "vat_registered",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
        sa.Column(
            "standard_rate_bp",
            sa.Integer(),
            server_default="1500",
            nullable=False,
        ),
        sa.Column("vat_registration_number", sa.String(length=40), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=True),
        sa.CheckConstraint(
            "standard_rate_bp >= 0 AND standard_rate_bp <= 10000",
            name=op.f("settings_standard_rate_range_check"),
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("settings_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["user.id"],
            name=op.f("settings_updated_by_fkey"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("organisation_id", name=op.f("settings_pkey")),
        schema=SCHEMA,
    )


def downgrade() -> None:
    op.drop_table("settings", schema=SCHEMA)
    op.drop_index(
        op.f("commerce_product_unit_product_id_idx"),
        table_name="product_unit",
        schema=SCHEMA,
    )
    op.drop_index(
        op.f("commerce_product_unit_organisation_id_idx"),
        table_name="product_unit",
        schema=SCHEMA,
    )
    op.drop_table("product_unit", schema=SCHEMA)
    op.drop_constraint(
        op.f("product_favourite_position_range_check"),
        "product",
        schema=SCHEMA,
        type_="check",
    )
    op.drop_column("product", "favourite_position", schema=SCHEMA)
    op.drop_column("product", "zero_rated", schema=SCHEMA)
