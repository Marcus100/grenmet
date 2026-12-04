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
    Integer,
    String,
    UniqueConstraint,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column

from src.commerce.constants import (
    BARCODE_MAX_LENGTH,
    DEFAULT_STANDARD_RATE_BP,
    MAX_AMOUNT_MINOR,
    MAX_RATE_BP,
    MAX_UNITS_PER_UNIT,
    PRODUCT_NAME_MAX_LENGTH,
    REGISTRATION_NUMBER_MAX_LENGTH,
    UNIT_NAME_MAX_LENGTH,
    BaseUnit,
    Currency,
)
from src.orm import Base
from src.utils.datetime import utc_now

_BASE_UNITS = ", ".join(f"'{unit.value}'" for unit in BaseUnit)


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
