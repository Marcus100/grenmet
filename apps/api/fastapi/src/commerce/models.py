"""Commerce tables in the ``commerce`` schema (ADR-0063, section 3).

Every row carries ``organisation_id``; services filter on it in SQL. Prices are
history: a row is never edited (trigger ``price_append_only``, migration
``commerce20261123``); a delete is allowed only as part of erasing the owning
organisation.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column

from src.commerce.constants import (
    BARCODE_MAX_LENGTH,
    DEFAULT_STANDARD_RATE_BP,
    LINE_DESCRIPTION_MAX_LENGTH,
    MAX_AMOUNT_MINOR,
    MAX_LINE_QUANTITY,
    MAX_RATE_BP,
    MAX_SALE_AMOUNT_MINOR,
    MAX_UNITS_PER_UNIT,
    PRODUCT_NAME_MAX_LENGTH,
    REGISTRATION_NUMBER_MAX_LENGTH,
    UNIT_NAME_MAX_LENGTH,
    VOID_REASON_MAX_LENGTH,
    BaseUnit,
    Currency,
    SaleKind,
)
from src.orm import Base
from src.utils.datetime import utc_now

_BASE_UNITS = ", ".join(f"'{unit.value}'" for unit in BaseUnit)
_SALE_KINDS = ", ".join(f"'{kind.value}'" for kind in SaleKind)


class Product(Base):
    __tablename__ = "product"
    __table_args__ = (
        UniqueConstraint("organisation_id", "name"),
        CheckConstraint(f"base_unit IN ({_BASE_UNITS})", name="base_unit_values"),
        CheckConstraint(
            "favourite_position IS NULL OR favourite_position >= 1",
            name="favourite_position_range",
        ),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(PRODUCT_NAME_MAX_LENGTH))
    base_unit: Mapped[str] = mapped_column(String(20))
    #: Zero-rated products carry no VAT on a receipt, even when registered.
    zero_rated: Mapped[bool] = mapped_column(default=False, server_default=false())
    #: The product's place on the favourites grid; NULL means not a favourite.
    favourite_position: Mapped[int | None]
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("user.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(default=utc_now)


class ProductUnit(Base):
    """A way of counting a product, with its own barcode (for example a case).

    ``id`` is the client's ID (offline phones create units before the server
    sees them). Mutable: a unit is corrected or removed, not kept as history.
    """

    __tablename__ = "product_unit"
    __table_args__ = (
        UniqueConstraint("organisation_id", "barcode"),
        CheckConstraint(
            f"units_per_unit >= 1 AND units_per_unit <= {MAX_UNITS_PER_UNIT}",
            name="units_per_unit_range",
        ),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), index=True
    )
    product_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("commerce.product.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(UNIT_NAME_MAX_LENGTH))
    units_per_unit: Mapped[int] = mapped_column(Integer)
    #: NULL means the unit has no barcode. Unique per organisation, never across.
    barcode: Mapped[str | None] = mapped_column(String(BARCODE_MAX_LENGTH))
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("user.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(default=utc_now)


class OrganisationSettings(Base):
    """Commerce settings of one organisation. Absent until first saved (defaults apply)."""

    __tablename__ = "settings"
    __table_args__ = (
        CheckConstraint(
            f"standard_rate_bp >= 0 AND standard_rate_bp <= {MAX_RATE_BP}",
            name="standard_rate_range",
        ),
        {"schema": "commerce"},
    )

    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), primary_key=True
    )
    vat_registered: Mapped[bool] = mapped_column(default=False, server_default=false())
    standard_rate_bp: Mapped[int] = mapped_column(
        Integer,
        default=DEFAULT_STANDARD_RATE_BP,
        server_default=str(DEFAULT_STANDARD_RATE_BP),
    )
    vat_registration_number: Mapped[str | None] = mapped_column(
        String(REGISTRATION_NUMBER_MAX_LENGTH)
    )
    updated_at: Mapped[datetime] = mapped_column(default=utc_now)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("user.id", ondelete="SET NULL")
    )


class Price(Base):
    __tablename__ = "price"
    __table_args__ = (
        UniqueConstraint("product_id", "effective_from"),
        CheckConstraint(
            f"amount_minor >= 0 AND amount_minor <= {MAX_AMOUNT_MINOR}",
            name="amount_range",
        ),
        CheckConstraint(
            f"currency IN ('{Currency.XCD.value}')", name="currency_values"
        ),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), index=True
    )
    product_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("commerce.product.id", ondelete="CASCADE"), index=True
    )
    amount_minor: Mapped[int] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3), default=Currency.XCD.value)
    effective_from: Mapped[datetime]
    #: Who made the row, kept as an id only: no foreign key, so erasing a user
    #: never has to UPDATE an append-only price row.
    created_by: Mapped[uuid.UUID | None]
    created_at: Mapped[datetime] = mapped_column(default=utc_now)


class ReceiptCounter(Base):
    """The last receipt number given out in an organisation (one row each, mutable).

    Incremented with ``INSERT ... ON CONFLICT DO UPDATE``, so two tills of the same
    organisation take turns on the row lock and never share a number.
    """

    __tablename__ = "receipt_counter"
    __table_args__ = (
        CheckConstraint("last_number >= 1", name="last_number_range"),
        {"schema": "commerce"},
    )

    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), primary_key=True
    )
    last_number: Mapped[int] = mapped_column(BigInteger)


class Sale(Base):
    """A completed sale, or a void that reverses one. Append-only.

    ``id`` is the client's ID, so a till that retries never records a sale twice.
    Trigger ``sale_append_only`` refuses UPDATE, and DELETE unless the organisation
    is gone (erasure cascade). A void is a second row of kind ``void`` with negated
    amounts and ``voids_sale_id`` naming the sale; a sale is voided at most once.
    ``created_by`` has no foreign key, so erasing a user never updates a sale.
    """

    __tablename__ = "sale"
    __table_args__ = (
        UniqueConstraint("organisation_id", "receipt_number"),
        UniqueConstraint("voids_sale_id"),
        CheckConstraint(f"kind IN ({_SALE_KINDS})", name="kind_values"),
        CheckConstraint(
            f"currency IN ('{Currency.XCD.value}')", name="currency_values"
        ),
        CheckConstraint(
            "(kind = 'sale' AND voids_sale_id IS NULL"
            f" AND total_minor >= 0 AND total_minor <= {MAX_SALE_AMOUNT_MINOR}"
            " AND tendered_minor >= total_minor AND void_reason IS NULL)"
            " OR (kind = 'void' AND voids_sale_id IS NOT NULL"
            f" AND total_minor <= 0 AND total_minor >= -{MAX_SALE_AMOUNT_MINOR}"
            " AND tendered_minor = 0)",
            name="kind_amounts",
        ),
        CheckConstraint(
            "change_minor = tendered_minor - total_minor", name="change_matches"
        ),
        CheckConstraint(
            f"tendered_minor >= 0 AND tendered_minor <= {MAX_SALE_AMOUNT_MINOR}",
            name="tendered_range",
        ),
        CheckConstraint("receipt_number >= 1", name="receipt_number_range"),
        Index(
            "commerce_sale_organisation_id_sold_at_idx", "organisation_id", "sold_at"
        ),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE")
    )
    #: Per-organisation sequence, from ``receipt_counter``. Voids take a number too.
    receipt_number: Mapped[int] = mapped_column(BigInteger)
    kind: Mapped[str] = mapped_column(String(10))
    voids_sale_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("commerce.sale.id", ondelete="CASCADE")
    )
    currency: Mapped[str] = mapped_column(String(3), default=Currency.XCD.value)
    #: Sum of the line totals (negative for a void).
    total_minor: Mapped[int] = mapped_column(BigInteger)
    #: Sum of the line VAT (negative for a void).
    vat_minor: Mapped[int] = mapped_column(BigInteger)
    #: Cash given (0 for a void).
    tendered_minor: Mapped[int] = mapped_column(BigInteger)
    #: Cash handed back: ``tendered - total`` (a void hands back the sale total).
    change_minor: Mapped[int] = mapped_column(BigInteger)
    #: SHA-256 of the canonical request, so a repeat of the client ID with a
    #: different body is told apart from a retry.
    request_hash: Mapped[str] = mapped_column(String(64))
    #: Optional reason for a void; always NULL on a sale.
    void_reason: Mapped[str | None] = mapped_column(String(VOID_REASON_MAX_LENGTH))
    #: When the sale was made; a void is dated when it is made, not on the sale's day.
    sold_at: Mapped[datetime]
    #: Who recorded the row: the seller, or for a void the person who voided.
    created_by: Mapped[uuid.UUID | None]
    created_at: Mapped[datetime] = mapped_column(default=utc_now)


class SaleLine(Base):
    """One line of a sale. Append-only, like its sale (trigger ``sale_line_append_only``).

    ``product_unit_id`` and ``product_id`` are plain ids with no foreign key: a unit
    removed later never changes a receipt. ``description`` keeps the printed text.
    """

    __tablename__ = "sale_line"
    __table_args__ = (
        UniqueConstraint("sale_id", "line_number"),
        CheckConstraint("line_number >= 1", name="line_number_range"),
        CheckConstraint(
            f"quantity <> 0 AND quantity >= -{MAX_LINE_QUANTITY}"
            f" AND quantity <= {MAX_LINE_QUANTITY}",
            name="quantity_range",
        ),
        CheckConstraint(
            f"unit_price_minor >= 0 AND unit_price_minor <= {MAX_SALE_AMOUNT_MINOR}",
            name="unit_price_range",
        ),
        CheckConstraint(
            "line_total_minor = quantity * unit_price_minor", name="total_matches"
        ),
        CheckConstraint(
            f"vat_rate_bp >= 0 AND vat_rate_bp <= {MAX_RATE_BP}",
            name="vat_rate_range",
        ),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), index=True
    )
    sale_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("commerce.sale.id", ondelete="CASCADE")
    )
    line_number: Mapped[int] = mapped_column(Integer)
    product_id: Mapped[uuid.UUID | None]
    product_unit_id: Mapped[uuid.UUID | None]
    description: Mapped[str] = mapped_column(String(LINE_DESCRIPTION_MAX_LENGTH))
    #: Negative on a void's lines.
    quantity: Mapped[int] = mapped_column(Integer)
    unit_price_minor: Mapped[int] = mapped_column(BigInteger)
    #: The catalogue price in force when sold; NULL for a custom amount or no price.
    catalogue_price_minor: Mapped[int | None] = mapped_column(BigInteger)
    line_total_minor: Mapped[int] = mapped_column(BigInteger)
    #: The rate in force when sold (basis points); the VAT shown follows settings.
    vat_rate_bp: Mapped[int] = mapped_column(Integer)
    vat_minor: Mapped[int] = mapped_column(BigInteger)
