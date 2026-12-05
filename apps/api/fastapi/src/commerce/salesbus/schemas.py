"""API shapes for Salesbus (never the ORM models; ADR-0025)."""

import uuid
from datetime import date
from typing import Annotated, Self

from pydantic import Field, StrictInt, StringConstraints, model_validator

from src.commerce.constants import MAX_AMOUNT_MINOR, Currency
from src.commerce.salesbus.constants import (
    MAX_LINE_QUANTITY,
    MAX_LINES_PER_VISIT,
    MAX_STOPS_PER_ROUTE,
    NOTE_MAX_LENGTH,
    ROUTE_NAME_MAX_LENGTH,
    SKIP_REASON_MAX_LENGTH,
    STOP_LABEL_MAX_LENGTH,
    VisitOutcome,
)
from src.models import BaseModel, UtcDateTime

AmountMinor = Annotated[StrictInt, Field(ge=0, le=MAX_AMOUNT_MINOR)]


def _text(max_length: int) -> StringConstraints:
    return StringConstraints(strip_whitespace=True, min_length=1, max_length=max_length)


class SalesbusStopCreate(BaseModel):
    #: The name the driver sees. For a customer, usually the shop's name.
    label: Annotated[str, _text(STOP_LABEL_MAX_LENGTH)]
    #: A customer of this organisation (``org.contact``); omit for a free-text stop.
    contact_id: Annotated[str, StringConstraints(max_length=100)] | None = None


class SalesbusRouteCreate(BaseModel):
    name: Annotated[str, _text(ROUTE_NAME_MAX_LENGTH)]
    #: In driving order; the first stop is position 1.
    stops: Annotated[
        list[SalesbusStopCreate], Field(min_length=1, max_length=MAX_STOPS_PER_ROUTE)
    ]


class SalesbusStopPublic(BaseModel):
    id: uuid.UUID
    position: int
    label: str
    contact_id: str | None


class SalesbusRoutePublic(BaseModel):
    id: uuid.UUID
    name: str
    stops: list[SalesbusStopPublic]
    created_at: UtcDateTime


class SalesbusRunStart(BaseModel):
    route_id: uuid.UUID


class SalesbusRunPublic(BaseModel):
    id: uuid.UUID
    route_id: uuid.UUID
    route_name: str
    #: The Grenada calendar date of the run.
    run_date: date
    driver_user_id: uuid.UUID | None
    started_at: UtcDateTime
    stops: list[SalesbusStopPublic]
    #: IDs of the stops that already have a visit on this run.
    visited_stop_ids: list[uuid.UUID]


class SalesbusVisitLineCreate(BaseModel):
    product_id: uuid.UUID
    #: A unit of the product (a case); omit for the product's base unit.
    unit_id: uuid.UUID | None = None
    quantity: Annotated[StrictInt, Field(ge=1, le=MAX_LINE_QUANTITY)]
    #: Price of one unit as charged, integer minor units, XCD.
    unit_price_minor: AmountMinor


class SalesbusVisitCreate(BaseModel):
    #: Client-generated ID. A repeat with the same body returns the first visit
    #: (200); a different body is 409 ``id_reused``.
    id: uuid.UUID
    stop_id: uuid.UUID
    outcome: VisitOutcome
    #: Naive values are read as UTC.
    arrived_at: UtcDateTime
    lines: Annotated[
        list[SalesbusVisitLineCreate], Field(max_length=MAX_LINES_PER_VISIT)
    ] = []
    cash_collected_minor: AmountMinor | None = None
    note: Annotated[str, _text(NOTE_MAX_LENGTH)] | None = None
    #: Required when ``outcome`` is ``skipped``, refused otherwise.
    skip_reason: Annotated[str, _text(SKIP_REASON_MAX_LENGTH)] | None = None

    @model_validator(mode="after")
    def _skipped_is_empty(self) -> Self:
        if self.outcome is VisitOutcome.SKIPPED:
            if self.skip_reason is None:
                raise ValueError("A skipped stop needs a skip_reason")
            if self.lines or self.cash_collected_minor is not None:
                raise ValueError("A skipped stop has no lines and no cash")
        elif self.skip_reason is not None:
            raise ValueError("skip_reason is only for a skipped stop")
        return self


class SalesbusVisitLinePublic(BaseModel):
    product_id: uuid.UUID
    unit_id: uuid.UUID | None
    units_per_unit: int
    quantity: int
    unit_price_minor: int
    line_total_minor: int


class SalesbusVisitPublic(BaseModel):
    id: uuid.UUID
    run_id: uuid.UUID
    stop_id: uuid.UUID
    outcome: VisitOutcome
    arrived_at: UtcDateTime
    lines: list[SalesbusVisitLinePublic]
    cash_collected_minor: int | None
    note: str | None
    skip_reason: str | None
    recorded_by: uuid.UUID | None
    created_at: UtcDateTime


class SalesbusProductTotal(BaseModel):
    product_id: uuid.UUID
    product_name: str
    #: Quantity in the product's base unit (cases times units per case).
    base_quantity: int
    amount_minor: int


class SalesbusRunSummary(BaseModel):
    run_id: uuid.UUID
    run_date: date
    currency: Currency
    stops_total: int
    visited_count: int
    skipped_count: int
    #: Sum of every line of every visit.
    sales_total_minor: int
    cash_collected_minor: int
    products: list[SalesbusProductTotal]
