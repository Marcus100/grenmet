"""Salesbus organisation routes: /api/v1/commerce/org/salesbus/... (ADR-0025 org zone).

Acts for the organisation in ``X-Barrels-Organisation``. Route set-up needs
``commerce.vans.manage`` (the office); the run routes take it or
``commerce.vans.drive`` (a driver, who only sees and writes runs assigned to them). Creating a route takes an
``Idempotency-Key`` (ADR-0026); starting a run and recording a visit are
idempotent by themselves (one run per route and date; the visit's client ID).
"""

import uuid
from dataclasses import dataclass
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Response, status

from src import idempotency
from src.commerce.constants import SALESBUS_APP, Currency
from src.commerce.dependencies import require_commerce_permission
from src.commerce.salesbus import schemas, service
from src.commerce.salesbus.constants import (
    VANS_DRIVE_KEY,
    VANS_MANAGE_KEY,
    VisitOutcome,
)
from src.commerce.salesbus.models import SalesbusRouteStop
from src.dependencies import SessionDep
from src.openapi_responses import AUTHENTICATED, BAD_REQUEST, CONFLICT, NOT_FOUND
from src.organisations import grants
from src.organisations.dependencies import OrgContext
from src.pagination import PaginatedResponse, PaginationDep

router = APIRouter(prefix="/commerce/org/salesbus", tags=["commerce"])

_VAN_APP = frozenset({SALESBUS_APP})
_office = require_commerce_permission(VANS_MANAGE_KEY, apps=_VAN_APP)
_van_staff = require_commerce_permission(VANS_MANAGE_KEY, VANS_DRIVE_KEY, apps=_VAN_APP)

#: Office: route set-up. Account sessions and Salesbus app sessions only.
VanManager = Annotated[OrgContext, Depends(_office)]


@dataclass(frozen=True)
class VanStaff:
    """The caller of a run route. ``driver_id`` is set for a driver without the
    office key: every run read and write is then limited to runs assigned to them."""

    org: OrgContext
    driver_id: uuid.UUID | None


async def _van_caller(
    session: SessionDep, org: Annotated[OrgContext, Depends(_van_staff)]
) -> VanStaff:
    held = await grants.effective_keys(session, membership=org.membership)
    office = VANS_MANAGE_KEY in held
    return VanStaff(org=org, driver_id=None if office else org.user.id)


VanWorker = Annotated[VanStaff, Depends(_van_caller)]

READ_ERRORS = {**AUTHENTICATED, **NOT_FOUND}
WRITE_ERRORS = {**AUTHENTICATED, **BAD_REQUEST, **NOT_FOUND, **CONFLICT}


def _stop_public(stop: SalesbusRouteStop) -> schemas.SalesbusStopPublic:
    return schemas.SalesbusStopPublic(
        id=stop.id, position=stop.position, label=stop.label, contact_id=stop.contact_id
    )


def _route_public(row: service.RouteRow) -> schemas.SalesbusRoutePublic:
    return schemas.SalesbusRoutePublic(
        id=row.route.id,
        name=row.route.name,
        stops=[_stop_public(stop) for stop in row.stops],
        created_at=row.route.created_at,
    )


def _run_public(row: service.RunRow) -> schemas.SalesbusRunPublic:
    return schemas.SalesbusRunPublic(
        id=row.run.id,
        route_id=row.route.id,
        route_name=row.route.name,
        run_date=row.run.run_date,
        driver_user_id=row.run.driver_user_id,
        started_at=row.run.started_at,
        stops=[_stop_public(stop) for stop in row.stops],
        visited_stop_ids=row.visited_stop_ids,
    )


def _visit_public(row: service.VisitRow) -> schemas.SalesbusVisitPublic:
    visit = row.visit
    return schemas.SalesbusVisitPublic(
        id=visit.id,
        run_id=visit.run_id,
        stop_id=visit.stop_id,
        outcome=VisitOutcome(visit.outcome),
        arrived_at=visit.arrived_at,
        lines=[
            schemas.SalesbusVisitLinePublic(
                product_id=line.product_id,
                unit_id=line.unit_id,
                units_per_unit=line.units_per_unit,
                quantity=line.quantity,
                unit_price_minor=line.unit_price_minor,
                line_total_minor=line.quantity * line.unit_price_minor,
            )
            for line in row.lines
        ],
        cash_collected_minor=visit.cash_collected_minor,
        note=visit.note,
        skip_reason=visit.skip_reason,
        recorded_by=visit.recorded_by,
        created_at=visit.created_at,
    )


@router.post(
    "/routes",
    response_model=schemas.SalesbusRoutePublic,
    status_code=status.HTTP_201_CREATED,
    summary="Create van route",
    description=(
        "Adds a route with its stops in driving order. A stop names a customer of "
        "this organisation or is free text. Names are unique per organisation."
    ),
    operation_id="commerceOrgCreateSalesbusRoute",
    responses=WRITE_ERRORS,
)
async def create_route(
    *,
    session: SessionDep,
    response: Response,
    org: VanManager,
    idempotency_key: idempotency.RequiredIdempotencyKey,
    payload: schemas.SalesbusRouteCreate,
) -> Any:
    async def handler() -> idempotency.HandlerResult:
        row = await service.create_route(
            session,
            organisation_id=org.organisation_id,
            actor_id=org.user.id,
            payload=payload,
        )
        return status.HTTP_201_CREATED, _route_public(row).model_dump(mode="json")

    result = await idempotency.run_idempotent(
        session,
        scope="commerce.salesbus-route-create",
        organisation_id=org.organisation_id,
        key=idempotency_key,
        request_body=payload.model_dump(mode="json"),
        handler=handler,
    )
    await session.commit()
    response.status_code = result.status_code
    if result.replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result.body


@router.get(
    "/routes",
    response_model=PaginatedResponse[schemas.SalesbusRoutePublic],
    status_code=status.HTTP_200_OK,
    summary="List van routes",
    description="The organisation's routes by name, each with its stops in order.",
    operation_id="commerceOrgListSalesbusRoutes",
    responses=READ_ERRORS,
)
async def list_routes(
    *, session: SessionDep, caller: VanWorker, pagination: PaginationDep
) -> Any:
    rows, total = await service.list_routes(
        session, organisation_id=caller.org.organisation_id, page=pagination
    )
    return PaginatedResponse(
        data=[_route_public(row) for row in rows],
        count=total,
        page=pagination.page,
        size=pagination.size,
    )


@router.post(
    "/runs",
    response_model=schemas.SalesbusRunPublic,
    status_code=status.HTTP_201_CREATED,
    summary="Start today's van run",
    description=(
        "Starts today's run (Grenada date) of a route, with the caller as driver. "
        "A route has one run per date: starting it again returns that run (200)."
    ),
    operation_id="commerceOrgStartSalesbusRun",
    responses={
        **WRITE_ERRORS,
        status.HTTP_200_OK: {"description": "Today's run had already started."},
    },
)
async def start_run(
    *,
    session: SessionDep,
    response: Response,
    caller: VanWorker,
    payload: schemas.SalesbusRunStart,
) -> Any:
    row, created = await service.start_run(
        session,
        organisation_id=caller.org.organisation_id,
        actor_id=caller.org.user.id,
        route_id=payload.route_id,
        own_runs_only=caller.driver_id is not None,
    )
    body = _run_public(row)
    await session.commit()
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return body


@router.get(
    "/runs",
    response_model=PaginatedResponse[schemas.SalesbusRunPublic],
    status_code=status.HTTP_200_OK,
    summary="List van runs",
    description="The organisation's runs, newest date first; optionally one date.",
    operation_id="commerceOrgListSalesbusRuns",
    responses=READ_ERRORS,
)
async def list_runs(
    *,
    session: SessionDep,
    caller: VanWorker,
    pagination: PaginationDep,
    run_date: Annotated[
        date | None, Query(description="Only runs on this date.")
    ] = None,
) -> Any:
    rows, total = await service.list_runs(
        session,
        organisation_id=caller.org.organisation_id,
        run_date=run_date,
        page=pagination,
        driver_id=caller.driver_id,
    )
    return PaginatedResponse(
        data=[_run_public(row) for row in rows],
        count=total,
        page=pagination.page,
        size=pagination.size,
    )


@router.get(
    "/runs/{run_id}",
    response_model=schemas.SalesbusRunPublic,
    status_code=status.HTTP_200_OK,
    summary="Get van run",
    description="One run with its stops in order and which stops have a visit.",
    operation_id="commerceOrgGetSalesbusRun",
    responses=READ_ERRORS,
)
async def get_run(*, session: SessionDep, caller: VanWorker, run_id: uuid.UUID) -> Any:
    row = await service.get_run(
        session,
        organisation_id=caller.org.organisation_id,
        run_id=run_id,
        driver_id=caller.driver_id,
    )
    return _run_public(row)


@router.post(
    "/runs/{run_id}/visits",
    response_model=schemas.SalesbusVisitPublic,
    status_code=status.HTTP_201_CREATED,
    summary="Record stop visit",
    description=(
        "Records what was delivered or sold at a stop, the cash collected, or that "
        "the stop was skipped. The client ID makes a repeat safe: the same ID and "
        "body return the stored visit (200); a different body is 409 id_reused. "
        "A stop has one visit per run."
    ),
    operation_id="commerceOrgRecordSalesbusVisit",
    responses={
        **WRITE_ERRORS,
        status.HTTP_200_OK: {
            "description": (
                "The client ID was already used with the same body: the stored visit "
                "is returned (replay)."
            )
        },
    },
)
async def record_visit(
    *,
    session: SessionDep,
    response: Response,
    caller: VanWorker,
    run_id: uuid.UUID,
    payload: schemas.SalesbusVisitCreate,
) -> Any:
    row, created = await service.record_visit(
        session,
        organisation_id=caller.org.organisation_id,
        actor_id=caller.org.user.id,
        run_id=run_id,
        payload=payload,
        driver_id=caller.driver_id,
    )
    body = _visit_public(row)
    await session.commit()
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return body


@router.get(
    "/runs/{run_id}/visits",
    response_model=list[schemas.SalesbusVisitPublic],
    status_code=status.HTTP_200_OK,
    summary="List run visits",
    description="Every visit of a run in arrival order, with its lines.",
    operation_id="commerceOrgListSalesbusVisits",
    responses=READ_ERRORS,
)
async def list_visits(
    *, session: SessionDep, caller: VanWorker, run_id: uuid.UUID
) -> Any:
    rows = await service.list_visits(
        session,
        organisation_id=caller.org.organisation_id,
        run_id=run_id,
        driver_id=caller.driver_id,
    )
    return [_visit_public(row) for row in rows]


@router.get(
    "/runs/{run_id}/summary",
    response_model=schemas.SalesbusRunSummary,
    status_code=status.HTTP_200_OK,
    summary="Get van run summary",
    description=(
        "End-of-day totals of a run: stops visited and skipped, totals by product "
        "and cash collected. Every total is the sum of the run's visits."
    ),
    operation_id="commerceOrgGetSalesbusRunSummary",
    responses=READ_ERRORS,
)
async def get_summary(
    *, session: SessionDep, caller: VanWorker, run_id: uuid.UUID
) -> Any:
    summary = await service.run_summary(
        session,
        organisation_id=caller.org.organisation_id,
        run_id=run_id,
        driver_id=caller.driver_id,
    )
    return schemas.SalesbusRunSummary(
        run_id=summary.run.id,
        run_date=summary.run.run_date,
        currency=Currency.XCD,
        stops_total=summary.stops_total,
        visited_count=summary.visited_count,
        skipped_count=summary.skipped_count,
        sales_total_minor=summary.sales_total_minor,
        cash_collected_minor=summary.cash_collected_minor,
        products=[
            schemas.SalesbusProductTotal(
                product_id=p.product_id,
                product_name=p.product_name,
                base_quantity=p.base_quantity,
                amount_minor=p.amount_minor,
            )
            for p in summary.products
        ],
    )
