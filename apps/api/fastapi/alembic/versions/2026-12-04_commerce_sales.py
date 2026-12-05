"""Commerce sales and receipts, online MVP (ADR-0063 section 4, #2667).

Additive only: three new tables in the ``commerce`` schema. ``receipt_counter``
holds each organisation's last receipt number. ``sale`` and ``sale_line`` are
append-only, as ``commerce.price``: a trigger refuses UPDATE, and refuses DELETE
unless the owning organisation is gone (erasure cascade). A void is a new
``sale`` row that reverses another, never an edit. No existing table changes.

Revision ID: commercesales20261204
Revises: appconnections20261204
"""

import sqlalchemy as sa

from alembic import op

revision = "commercesales20261204"
down_revision = "appconnections20261204"
branch_labels = None
depends_on = None

SCHEMA = "commerce"
MAX_AMOUNT = 10_000_000_000
MAX_QUANTITY = 10_000

APPEND_ONLY = """
CREATE FUNCTION commerce.{table}_is_append_only() RETURNS trigger AS $$
BEGIN
  -- Erasing an organisation cascades after the organisation row is gone; only
  -- that case may delete a row.
  IF TG_OP = 'DELETE' AND NOT EXISTS (
    SELECT 1 FROM org.organisation WHERE id = OLD.organisation_id
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'commerce.{table} is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER {table}_append_only
  BEFORE UPDATE OR DELETE ON commerce.{table}
  FOR EACH ROW EXECUTE FUNCTION commerce.{table}_is_append_only();
"""


def upgrade() -> None:
    op.create_table(
        "receipt_counter",
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("last_number", sa.BigInteger(), nullable=False),
        sa.CheckConstraint(
            "last_number >= 1", name=op.f("receipt_counter_last_number_range_check")
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("receipt_counter_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("organisation_id", name=op.f("receipt_counter_pkey")),
        schema=SCHEMA,
    )
    op.create_table(
        "sale",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("receipt_number", sa.BigInteger(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("voids_sale_id", sa.Uuid(), nullable=True),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("total_minor", sa.BigInteger(), nullable=False),
        sa.Column("vat_minor", sa.BigInteger(), nullable=False),
        sa.Column("tendered_minor", sa.BigInteger(), nullable=False),
        sa.Column("change_minor", sa.BigInteger(), nullable=False),
        sa.Column("request_hash", sa.String(length=64), nullable=False),
        sa.Column("sold_at", sa.DateTime(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "kind IN ('sale', 'void')", name=op.f("sale_kind_values_check")
        ),
        sa.CheckConstraint(
            "currency IN ('XCD')", name=op.f("sale_currency_values_check")
        ),
        sa.CheckConstraint(
            "(kind = 'sale' AND voids_sale_id IS NULL"
            f" AND total_minor >= 0 AND total_minor <= {MAX_AMOUNT}"
            " AND tendered_minor >= total_minor)"
            " OR (kind = 'void' AND voids_sale_id IS NOT NULL"
            f" AND total_minor <= 0 AND total_minor >= -{MAX_AMOUNT}"
            " AND tendered_minor = 0)",
            name=op.f("sale_kind_amounts_check"),
        ),
        sa.CheckConstraint(
            "change_minor = tendered_minor - total_minor",
            name=op.f("sale_change_matches_check"),
        ),
        sa.CheckConstraint(
            f"tendered_minor >= 0 AND tendered_minor <= {MAX_AMOUNT}",
            name=op.f("sale_tendered_range_check"),
        ),
        sa.CheckConstraint(
            "receipt_number >= 1", name=op.f("sale_receipt_number_range_check")
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("sale_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["voids_sale_id"],
            [f"{SCHEMA}.sale.id"],
            name=op.f("sale_voids_sale_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("sale_pkey")),
        sa.UniqueConstraint(
            "organisation_id", "receipt_number", name=op.f("sale_organisation_id_key")
        ),
        sa.UniqueConstraint("voids_sale_id", name=op.f("sale_voids_sale_id_key")),
        schema=SCHEMA,
    )
    op.create_index(
        "commerce_sale_organisation_id_sold_at_idx",
        "sale",
        ["organisation_id", "sold_at"],
        unique=False,
        schema=SCHEMA,
    )
    op.create_table(
        "sale_line",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("sale_id", sa.Uuid(), nullable=False),
        sa.Column("line_number", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=True),
        sa.Column("product_unit_id", sa.Uuid(), nullable=True),
        sa.Column("description", sa.String(length=200), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("unit_price_minor", sa.BigInteger(), nullable=False),
        sa.Column("line_total_minor", sa.BigInteger(), nullable=False),
        sa.Column("vat_rate_bp", sa.Integer(), nullable=False),
        sa.Column("vat_minor", sa.BigInteger(), nullable=False),
        sa.CheckConstraint(
            "line_number >= 1", name=op.f("sale_line_line_number_range_check")
        ),
        sa.CheckConstraint(
            f"quantity <> 0 AND quantity >= -{MAX_QUANTITY}"
            f" AND quantity <= {MAX_QUANTITY}",
            name=op.f("sale_line_quantity_range_check"),
        ),
        sa.CheckConstraint(
            f"unit_price_minor >= 0 AND unit_price_minor <= {MAX_AMOUNT}",
            name=op.f("sale_line_unit_price_range_check"),
        ),
        sa.CheckConstraint(
            "line_total_minor = quantity * unit_price_minor",
            name=op.f("sale_line_total_matches_check"),
        ),
        sa.CheckConstraint(
            "vat_rate_bp >= 0 AND vat_rate_bp <= 10000",
            name=op.f("sale_line_vat_rate_range_check"),
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("sale_line_organisation_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["sale_id"],
            [f"{SCHEMA}.sale.id"],
            name=op.f("sale_line_sale_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("sale_line_pkey")),
        sa.UniqueConstraint(
            "sale_id", "line_number", name=op.f("sale_line_sale_id_key")
        ),
        schema=SCHEMA,
    )
    op.create_index(
        op.f("commerce_sale_line_organisation_id_idx"),
        "sale_line",
        ["organisation_id"],
        unique=False,
        schema=SCHEMA,
    )
    op.execute(APPEND_ONLY.format(table="sale"))
    op.execute(APPEND_ONLY.format(table="sale_line"))


def downgrade() -> None:
    for table in ("sale_line", "sale"):
        op.execute(f"DROP TRIGGER {table}_append_only ON commerce.{table}")
        op.execute(f"DROP FUNCTION commerce.{table}_is_append_only()")
    op.drop_index(
        op.f("commerce_sale_line_organisation_id_idx"),
        table_name="sale_line",
        schema=SCHEMA,
    )
    op.drop_table("sale_line", schema=SCHEMA)
    op.drop_index(
        "commerce_sale_organisation_id_sold_at_idx", table_name="sale", schema=SCHEMA
    )
    op.drop_table("sale", schema=SCHEMA)
    op.drop_table("receipt_counter", schema=SCHEMA)
