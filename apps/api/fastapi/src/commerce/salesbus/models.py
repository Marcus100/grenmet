"""Salesbus tables in the ``commerce`` schema (ADR-0063, phase 2 MVP, #2669).

Every row carries ``organisation_id``; services filter on it in SQL. A visit's
``id`` is the driver's client ID, so a repeat of the same visit stores nothing new.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from src.commerce.constants import MAX_AMOUNT_MINOR
from src.commerce.salesbus.constants import (
    MAX_LINE_QUANTITY,
    NOTE_MAX_LENGTH,
    ROUTE_NAME_MAX_LENGTH,
    SKIP_REASON_MAX_LENGTH,
    STOP_LABEL_MAX_LENGTH,
    VisitOutcome,
)
from src.orm import Base
from src.utils.datetime import utc_now

_OUTCOMES = ", ".join(f"'{outcome.value}'" for outcome in VisitOutcome)


class SalesbusRoute(Base):
    __tablename__ = "salesbus_route"
    __table_args__ = (
        UniqueConstraint("organisation_id", "name"),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(ROUTE_NAME_MAX_LENGTH))
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("user.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(default=utc_now)


class SalesbusRouteStop(Base):
    """One stop on a route, in order. ``contact_id`` names a customer (``org.contact``)."""

    __tablename__ = "salesbus_route_stop"
    __table_args__ = (
        UniqueConstraint("route_id", "position"),
        CheckConstraint("position >= 1", name="position_range"),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), index=True
    )
    route_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("commerce.salesbus_route.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    #: The stop's name on the driver's list; kept when the customer is erased.
    label: Mapped[str] = mapped_column(String(STOP_LABEL_MAX_LENGTH))
    contact_id: Mapped[str | None] = mapped_column(
        String(100), ForeignKey("org.contact.id", ondelete="SET NULL"), index=True
    )


class SalesbusRun(Base):
    """One route driven on one local date by one driver."""

    __tablename__ = "salesbus_run"
    __table_args__ = (
        UniqueConstraint("route_id", "run_date"),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), index=True
    )
    route_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("commerce.salesbus_route.id", ondelete="CASCADE"), index=True
    )
    #: The Grenada calendar date of the run.
    run_date: Mapped[date]
    driver_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("user.id", ondelete="SET NULL"), index=True
    )
    started_at: Mapped[datetime] = mapped_column(default=utc_now)


class SalesbusVisit(Base):
    """What happened at one stop of a run. ``id`` is the driver's client ID."""

    __tablename__ = "salesbus_visit"
    __table_args__ = (
        UniqueConstraint("run_id", "stop_id"),
        CheckConstraint(f"outcome IN ({_OUTCOMES})", name="outcome_values"),
        CheckConstraint(
            "cash_collected_minor IS NULL OR "
            f"(cash_collected_minor >= 0 AND cash_collected_minor <= {MAX_AMOUNT_MINOR})",
            name="cash_collected_range",
        ),
        CheckConstraint(
            "(outcome = 'skipped') = (skip_reason IS NOT NULL)",
            name="skip_reason_when_skipped",
        ),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), index=True
    )
    run_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("commerce.salesbus_run.id", ondelete="CASCADE"), index=True
    )
    stop_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("commerce.salesbus_route_stop.id", ondelete="CASCADE"), index=True
    )
    outcome: Mapped[str] = mapped_column(String(20))
    arrived_at: Mapped[datetime]
    cash_collected_minor: Mapped[int | None] = mapped_column(BigInteger)
    note: Mapped[str | None] = mapped_column(String(NOTE_MAX_LENGTH))
    skip_reason: Mapped[str | None] = mapped_column(String(SKIP_REASON_MAX_LENGTH))
    #: SHA-256 of the canonical request body: a repeat must match it exactly.
    request_hash: Mapped[str] = mapped_column(String(64))
    recorded_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("user.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(default=utc_now)


class SalesbusVisitLine(Base):
    """A product delivered or sold at a visit, at the price the driver charged."""

    __tablename__ = "salesbus_visit_line"
    __table_args__ = (
        UniqueConstraint("visit_id", "line_number"),
        CheckConstraint(
            f"quantity >= 1 AND quantity <= {MAX_LINE_QUANTITY}",
            name="quantity_range",
        ),
        CheckConstraint(
            f"unit_price_minor >= 0 AND unit_price_minor <= {MAX_AMOUNT_MINOR}",
            name="unit_price_range",
        ),
        CheckConstraint("units_per_unit >= 1", name="units_per_unit_range"),
        {"schema": "commerce"},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("org.organisation.id", ondelete="CASCADE"), index=True
    )
    visit_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("commerce.salesbus_visit.id", ondelete="CASCADE"), index=True
    )
    line_number: Mapped[int] = mapped_column(Integer)
    product_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("commerce.product.id", ondelete="CASCADE"), index=True
    )
    #: NULL means the product's base unit.
    unit_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("commerce.product_unit.id", ondelete="SET NULL")
    )
    #: Copied from the unit when recorded, so a later unit change keeps the total.
    units_per_unit: Mapped[int] = mapped_column(Integer)
    quantity: Mapped[int] = mapped_column(Integer)
    #: Price of one ``unit`` (or one base unit), integer minor units, XCD.
    unit_price_minor: Mapped[int] = mapped_column(BigInteger)
