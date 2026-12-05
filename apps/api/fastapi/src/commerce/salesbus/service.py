"""Salesbus rules: routes, today's run, stop visits and the end-of-day summary.

Every function takes ``organisation_id`` and filters on it in SQL; another
organisation's object answers 404 (ADR-0063, decision 2.1). Services flush;
routers commit.
"""

import hashlib
import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

from sqlalchemy import BigInteger, cast, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.commerce.exceptions import ClientIdReusedError
from src.commerce.models import Product, ProductUnit
from src.commerce.salesbus import schemas
from src.commerce.salesbus.constants import (
    ARRIVAL_SLACK_HOURS,
    MAX_LINE_BASE_QUANTITY,
    VisitOutcome,
)
from src.commerce.salesbus.exceptions import (
    ArrivalOutsideRunError,
    ContactNotFoundError,
    LineItemNotFoundError,
    LineTooLargeError,
    RouteNameTakenError,
    RouteNotFoundError,
    RunNotFoundError,
    RunTakenError,
    StopAlreadyVisitedError,
    StopNotFoundError,
)
from src.commerce.salesbus.models import (
    SalesbusRoute,
    SalesbusRouteStop,
    SalesbusRun,
    SalesbusVisit,
    SalesbusVisitLine,
)
from src.contacts.models import Contact
from src.pagination import PaginationParams
from src.utils.datetime import utc_now
from src.utils.timezones import GRENADA, local_to_utc, local_today

logger = logging.getLogger(__name__)

ROUTE_NAME_CONSTRAINT = "salesbus_route_organisation_id_key"
RUN_DAY_CONSTRAINT = "salesbus_run_route_id_key"
VISIT_ID_CONSTRAINT = "salesbus_visit_pkey"
VISIT_STOP_CONSTRAINT = "salesbus_visit_run_id_key"


@dataclass(frozen=True)
class RouteRow:
    route: SalesbusRoute
    stops: list[SalesbusRouteStop]


@dataclass(frozen=True)
class RunRow:
    run: SalesbusRun
    route: SalesbusRoute
    stops: list[SalesbusRouteStop]
    visited_stop_ids: list[uuid.UUID]


@dataclass(frozen=True)
class VisitRow:
    visit: SalesbusVisit
    lines: list[SalesbusVisitLine]


@dataclass(frozen=True)
class ProductTotal:
    product_id: uuid.UUID
    product_name: str
    base_quantity: int
    amount_minor: int


@dataclass(frozen=True)
class RunSummary:
    run: SalesbusRun
    stops_total: int
    visited_count: int
    skipped_count: int
    sales_total_minor: int
    cash_collected_minor: int
    products: list[ProductTotal]


def _constraint_name(exc: IntegrityError) -> str | None:
    cause = exc.orig.__cause__ if exc.orig is not None else None
    name = getattr(cause, "constraint_name", None)
    return name if isinstance(name, str) else None


def _naive_utc(moment: datetime) -> datetime:
    return moment.astimezone(UTC).replace(tzinfo=None) if moment.tzinfo else moment


# Routes -------------------------------------------------------------------------


async def _stops_of(
    session: AsyncSession, *, organisation_id: str, route_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[SalesbusRouteStop]]:
    grouped: dict[uuid.UUID, list[SalesbusRouteStop]] = {rid: [] for rid in route_ids}
    if not route_ids:
        return grouped
    rows = await session.scalars(
        select(SalesbusRouteStop)
        .where(
            SalesbusRouteStop.organisation_id == organisation_id,
            SalesbusRouteStop.route_id.in_(route_ids),
        )
        .order_by(SalesbusRouteStop.route_id, SalesbusRouteStop.position)
    )
    for stop in rows.all():
        grouped[stop.route_id].append(stop)
    return grouped


async def create_route(
    session: AsyncSession,
    *,
    organisation_id: str,
    actor_id: uuid.UUID,
    payload: schemas.SalesbusRouteCreate,
) -> RouteRow:
    contact_ids = {s.contact_id for s in payload.stops if s.contact_id is not None}
    if contact_ids:
        found = set(
            (
                await session.scalars(
                    select(Contact.id).where(
                        Contact.organisation_id == organisation_id,
                        Contact.id.in_(contact_ids),
                    )
                )
            ).all()
        )
        if found != contact_ids:
            raise ContactNotFoundError()
    taken = await session.scalar(
        select(SalesbusRoute.id).where(
            SalesbusRoute.organisation_id == organisation_id,
            SalesbusRoute.name == payload.name,
        )
    )
    if taken is not None:
        raise RouteNameTakenError()
    route = SalesbusRoute(
        id=uuid.uuid4(),
        organisation_id=organisation_id,
        name=payload.name,
        created_by=actor_id,
        created_at=utc_now(),
    )
    stops = [
        SalesbusRouteStop(
            id=uuid.uuid4(),
            organisation_id=organisation_id,
            route_id=route.id,
            position=position,
            label=stop.label,
            contact_id=stop.contact_id,
        )
        for position, stop in enumerate(payload.stops, start=1)
    ]
    try:
        async with session.begin_nested():
            session.add(route)
            await session.flush()
            session.add_all(stops)
            await session.flush()
    except IntegrityError as exc:
        if _constraint_name(exc) == ROUTE_NAME_CONSTRAINT:
            raise RouteNameTakenError() from exc
        raise
    logger.info(
        "Salesbus route created",
        extra={"organisation_id": organisation_id, "user_id": str(actor_id)},
    )
    return RouteRow(route=route, stops=stops)


async def list_routes(
    session: AsyncSession, *, organisation_id: str, page: PaginationParams
) -> tuple[list[RouteRow], int]:
    where = SalesbusRoute.organisation_id == organisation_id
    total = await session.scalar(select(func.count()).where(where)) or 0
    routes = list(
        (
            await session.scalars(
                select(SalesbusRoute)
                .where(where)
                .order_by(SalesbusRoute.name, SalesbusRoute.id)
                .offset(page.skip)
                .limit(page.limit)
            )
        ).all()
    )
    stops = await _stops_of(
        session,
        organisation_id=organisation_id,
        route_ids=[route.id for route in routes],
    )
    return [RouteRow(route=r, stops=stops[r.id]) for r in routes], total


async def _get_route(
    session: AsyncSession, *, organisation_id: str, route_id: uuid.UUID
) -> SalesbusRoute:
    route = await session.scalar(
        select(SalesbusRoute).where(
            SalesbusRoute.id == route_id,
            SalesbusRoute.organisation_id == organisation_id,
        )
    )
    if route is None:
        raise RouteNotFoundError()
    return route


# Runs ---------------------------------------------------------------------------


async def _run_row(
    session: AsyncSession, *, organisation_id: str, run: SalesbusRun
) -> RunRow:
    route = await _get_route(
        session, organisation_id=organisation_id, route_id=run.route_id
    )
    stops = await _stops_of(
        session, organisation_id=organisation_id, route_ids=[route.id]
    )
    visited = (
        await session.scalars(
            select(SalesbusVisit.stop_id).where(
                SalesbusVisit.organisation_id == organisation_id,
                SalesbusVisit.run_id == run.id,
            )
        )
    ).all()
    return RunRow(
        run=run, route=route, stops=stops[route.id], visited_stop_ids=list(visited)
    )


async def start_run(
    session: AsyncSession,
    *,
    organisation_id: str,
    actor_id: uuid.UUID,
    route_id: uuid.UUID,
    own_runs_only: bool = False,
) -> tuple[RunRow, bool]:
    """Starts today's run of a route. Returns ``(run, created)``.

    A route has one run per Grenada date: starting it again returns that run
    (``created`` False), whoever started it. With ``own_runs_only`` (a driver
    without the office key) another driver's run is ``RunTakenError``, not shown.
    """
    await _get_route(session, organisation_id=organisation_id, route_id=route_id)
    today = local_today(GRENADA)
    existing_query = select(SalesbusRun).where(
        SalesbusRun.organisation_id == organisation_id,
        SalesbusRun.route_id == route_id,
        SalesbusRun.run_date == today,
    )
    existing = await session.scalar(existing_query)
    if existing is None:
        run = SalesbusRun(
            id=uuid.uuid4(),
            organisation_id=organisation_id,
            route_id=route_id,
            run_date=today,
            driver_user_id=actor_id,
            started_at=utc_now(),
        )
        try:
            async with session.begin_nested():
                session.add(run)
                await session.flush()
        except IntegrityError as exc:
            if _constraint_name(exc) != RUN_DAY_CONSTRAINT:
                raise
            existing = await session.scalar(existing_query)
            if existing is None:
                raise
        else:
            logger.info(
                "Salesbus run started",
                extra={"organisation_id": organisation_id, "user_id": str(actor_id)},
            )
            return await _run_row(
                session, organisation_id=organisation_id, run=run
            ), True
    if own_runs_only and existing.driver_user_id != actor_id:
        raise RunTakenError()
    return await _run_row(session, organisation_id=organisation_id, run=existing), False


async def _get_run(
    session: AsyncSession,
    *,
    organisation_id: str,
    run_id: uuid.UUID,
    driver_id: uuid.UUID | None = None,
) -> SalesbusRun:
    """The run, or 404. With ``driver_id`` (a driver without the office key) only a
    run assigned to that person is found; another driver's run is a 404 too."""
    conditions = [
        SalesbusRun.id == run_id,
        SalesbusRun.organisation_id == organisation_id,
    ]
    if driver_id is not None:
        conditions.append(SalesbusRun.driver_user_id == driver_id)
    run = await session.scalar(select(SalesbusRun).where(*conditions))
    if run is None:
        raise RunNotFoundError()
    return run


async def get_run(
    session: AsyncSession,
    *,
    organisation_id: str,
    run_id: uuid.UUID,
    driver_id: uuid.UUID | None = None,
) -> RunRow:
    run = await _get_run(
        session, organisation_id=organisation_id, run_id=run_id, driver_id=driver_id
    )
    return await _run_row(session, organisation_id=organisation_id, run=run)


async def list_runs(
    session: AsyncSession,
    *,
    organisation_id: str,
    run_date: date | None,
    page: PaginationParams,
    driver_id: uuid.UUID | None = None,
) -> tuple[list[RunRow], int]:
    """Runs newest date first, each with its route, stops and visited stops."""
    conditions = [SalesbusRun.organisation_id == organisation_id]
    if run_date is not None:
        conditions.append(SalesbusRun.run_date == run_date)
    if driver_id is not None:
        conditions.append(SalesbusRun.driver_user_id == driver_id)
    total = await session.scalar(select(func.count()).where(*conditions)) or 0
    rows = (
        await session.execute(
            select(SalesbusRun, SalesbusRoute)
            .join(
                SalesbusRoute,
                (SalesbusRoute.id == SalesbusRun.route_id)
                & (SalesbusRoute.organisation_id == organisation_id),
            )
            .where(*conditions)
            .order_by(SalesbusRun.run_date.desc(), SalesbusRoute.name, SalesbusRun.id)
            .offset(page.skip)
            .limit(page.limit)
        )
    ).all()
    stops = await _stops_of(
        session,
        organisation_id=organisation_id,
        route_ids=list({row[1].id for row in rows}),
    )
    visited: dict[uuid.UUID, list[uuid.UUID]] = {row[0].id: [] for row in rows}
    if visited:
        pairs = await session.execute(
            select(SalesbusVisit.run_id, SalesbusVisit.stop_id).where(
                SalesbusVisit.organisation_id == organisation_id,
                SalesbusVisit.run_id.in_(list(visited)),
            )
        )
        for run_id, stop_id in pairs.all():
            visited[run_id].append(stop_id)
    result = [
        RunRow(
            run=run,
            route=route,
            stops=stops[route.id],
            visited_stop_ids=visited[run.id],
        )
        for run, route in rows
    ]
    return result, total


# Visits -------------------------------------------------------------------------


def _request_hash(run_id: uuid.UUID, payload: schemas.SalesbusVisitCreate) -> str:
    canonical = f"{run_id}|{payload.model_dump_json()}"
    return hashlib.sha256(canonical.encode()).hexdigest()


async def _visit_lines(
    session: AsyncSession, *, organisation_id: str, visit_id: uuid.UUID
) -> list[SalesbusVisitLine]:
    rows = await session.scalars(
        select(SalesbusVisitLine)
        .where(
            SalesbusVisitLine.organisation_id == organisation_id,
            SalesbusVisitLine.visit_id == visit_id,
        )
        .order_by(SalesbusVisitLine.line_number)
    )
    return list(rows.all())


async def _resolve_lines(
    session: AsyncSession,
    *,
    organisation_id: str,
    lines: list[schemas.SalesbusVisitLineCreate],
) -> list[int]:
    """Units per unit of each line; 404 if a product or unit is not this organisation's."""
    product_ids = {line.product_id for line in lines}
    unit_ids = {line.unit_id for line in lines if line.unit_id is not None}
    if product_ids:
        found = set(
            (
                await session.scalars(
                    select(Product.id).where(
                        Product.organisation_id == organisation_id,
                        Product.id.in_(product_ids),
                    )
                )
            ).all()
        )
        if found != product_ids:
            raise LineItemNotFoundError()
    units: dict[uuid.UUID, ProductUnit] = {}
    if unit_ids:
        units = {
            unit.id: unit
            for unit in (
                await session.scalars(
                    select(ProductUnit).where(
                        ProductUnit.organisation_id == organisation_id,
                        ProductUnit.id.in_(unit_ids),
                    )
                )
            ).all()
        }
    sizes: list[int] = []
    for line in lines:
        if line.unit_id is None:
            sizes.append(1)
            continue
        unit = units.get(line.unit_id)
        if unit is None or unit.product_id != line.product_id:
            raise LineItemNotFoundError()
        sizes.append(unit.units_per_unit)
    for line, size in zip(lines, sizes, strict=True):
        if line.quantity * size > MAX_LINE_BASE_QUANTITY:
            raise LineTooLargeError()
    return sizes


def _check_arrival(run: SalesbusRun, arrived_at: datetime) -> None:
    slack = timedelta(hours=ARRIVAL_SLACK_HOURS)
    day_start = local_to_utc(run.run_date, time.min, GRENADA)
    day_end = day_start + timedelta(days=1)
    if not day_start - slack <= arrived_at <= day_end + slack:
        raise ArrivalOutsideRunError()


async def record_visit(
    session: AsyncSession,
    *,
    organisation_id: str,
    actor_id: uuid.UUID,
    run_id: uuid.UUID,
    payload: schemas.SalesbusVisitCreate,
    driver_id: uuid.UUID | None = None,
) -> tuple[VisitRow, bool]:
    """Records a visit. Returns ``(visit, created)``; ``created`` is False on a repeat.

    The same client ID with the same body (and run) returns the stored visit. A
    different body, or an ID used anywhere else, is ``id_reused`` without saying which.
    """
    run = await _get_run(
        session, organisation_id=organisation_id, run_id=run_id, driver_id=driver_id
    )
    request_hash = _request_hash(run_id, payload)
    existing = await session.scalar(
        select(SalesbusVisit).where(
            SalesbusVisit.id == payload.id,
            SalesbusVisit.organisation_id == organisation_id,
        )
    )
    if existing is not None:
        if existing.request_hash != request_hash:
            raise ClientIdReusedError()
        lines = await _visit_lines(
            session, organisation_id=organisation_id, visit_id=existing.id
        )
        return VisitRow(visit=existing, lines=lines), False

    stop = await session.scalar(
        select(SalesbusRouteStop).where(
            SalesbusRouteStop.id == payload.stop_id,
            SalesbusRouteStop.organisation_id == organisation_id,
            SalesbusRouteStop.route_id == run.route_id,
        )
    )
    if stop is None:
        raise StopNotFoundError()
    arrived_at = _naive_utc(payload.arrived_at)
    _check_arrival(run, arrived_at)
    sizes = await _resolve_lines(
        session, organisation_id=organisation_id, lines=payload.lines
    )
    already = await session.scalar(
        select(SalesbusVisit.id).where(
            SalesbusVisit.organisation_id == organisation_id,
            SalesbusVisit.run_id == run_id,
            SalesbusVisit.stop_id == stop.id,
        )
    )
    if already is not None:
        raise StopAlreadyVisitedError()

    visit = SalesbusVisit(
        id=payload.id,
        organisation_id=organisation_id,
        run_id=run_id,
        stop_id=stop.id,
        outcome=payload.outcome.value,
        arrived_at=arrived_at,
        cash_collected_minor=payload.cash_collected_minor,
        note=payload.note,
        skip_reason=payload.skip_reason,
        request_hash=request_hash,
        recorded_by=actor_id,
        created_at=utc_now(),
    )
    lines = [
        SalesbusVisitLine(
            id=uuid.uuid4(),
            organisation_id=organisation_id,
            visit_id=payload.id,
            line_number=number,
            product_id=line.product_id,
            unit_id=line.unit_id,
            units_per_unit=size,
            quantity=line.quantity,
            unit_price_minor=line.unit_price_minor,
        )
        for number, (line, size) in enumerate(
            zip(payload.lines, sizes, strict=True), start=1
        )
    ]
    try:
        async with session.begin_nested():
            session.add(visit)
            await session.flush()
            session.add_all(lines)
            await session.flush()
    except IntegrityError as exc:
        constraint = _constraint_name(exc)
        if constraint == VISIT_ID_CONSTRAINT:
            # The client ID is the global primary key: it exists, somewhere.
            raise ClientIdReusedError() from exc
        if constraint == VISIT_STOP_CONSTRAINT:
            raise StopAlreadyVisitedError() from exc
        raise
    logger.info(
        "Salesbus visit recorded",
        extra={"organisation_id": organisation_id, "user_id": str(actor_id)},
    )
    return VisitRow(visit=visit, lines=lines), True


async def list_visits(
    session: AsyncSession,
    *,
    organisation_id: str,
    run_id: uuid.UUID,
    driver_id: uuid.UUID | None = None,
) -> list[VisitRow]:
    await _get_run(
        session, organisation_id=organisation_id, run_id=run_id, driver_id=driver_id
    )
    visits = list(
        (
            await session.scalars(
                select(SalesbusVisit)
                .where(
                    SalesbusVisit.organisation_id == organisation_id,
                    SalesbusVisit.run_id == run_id,
                )
                .order_by(SalesbusVisit.arrived_at, SalesbusVisit.id)
            )
        ).all()
    )
    grouped: dict[uuid.UUID, list[SalesbusVisitLine]] = {v.id: [] for v in visits}
    if visits:
        rows = await session.scalars(
            select(SalesbusVisitLine)
            .where(
                SalesbusVisitLine.organisation_id == organisation_id,
                SalesbusVisitLine.visit_id.in_(list(grouped)),
            )
            .order_by(SalesbusVisitLine.visit_id, SalesbusVisitLine.line_number)
        )
        for line in rows.all():
            grouped[line.visit_id].append(line)
    return [VisitRow(visit=v, lines=grouped[v.id]) for v in visits]


# Summary ------------------------------------------------------------------------


async def run_summary(
    session: AsyncSession,
    *,
    organisation_id: str,
    run_id: uuid.UUID,
    driver_id: uuid.UUID | None = None,
) -> RunSummary:
    """Totals of a run, computed in SQL from its visits and lines."""
    run = await _get_run(
        session, organisation_id=organisation_id, run_id=run_id, driver_id=driver_id
    )
    stops_total = (
        await session.scalar(
            select(func.count()).where(
                SalesbusRouteStop.organisation_id == organisation_id,
                SalesbusRouteStop.route_id == run.route_id,
            )
        )
        or 0
    )
    counts = (
        await session.execute(
            select(
                func.count().filter(
                    SalesbusVisit.outcome == VisitOutcome.VISITED.value
                ),
                func.count().filter(
                    SalesbusVisit.outcome == VisitOutcome.SKIPPED.value
                ),
                func.coalesce(func.sum(SalesbusVisit.cash_collected_minor), 0),
            ).where(
                SalesbusVisit.organisation_id == organisation_id,
                SalesbusVisit.run_id == run_id,
            )
        )
    ).one()
    line_amount = (
        cast(SalesbusVisitLine.quantity, BigInteger)
        * SalesbusVisitLine.unit_price_minor
    )
    # 64-bit before multiplying: two in-range 32-bit columns can overflow INTEGER.
    base_quantity = (
        cast(SalesbusVisitLine.quantity, BigInteger) * SalesbusVisitLine.units_per_unit
    )
    product_rows = (
        await session.execute(
            select(
                Product.id,
                Product.name,
                func.sum(base_quantity),
                func.sum(line_amount),
            )
            .select_from(SalesbusVisitLine)
            .join(
                SalesbusVisit,
                (SalesbusVisit.id == SalesbusVisitLine.visit_id)
                & (SalesbusVisit.organisation_id == organisation_id),
            )
            .join(
                Product,
                (Product.id == SalesbusVisitLine.product_id)
                & (Product.organisation_id == organisation_id),
            )
            .where(
                SalesbusVisitLine.organisation_id == organisation_id,
                SalesbusVisit.run_id == run_id,
            )
            .group_by(Product.id, Product.name)
            .order_by(Product.name, Product.id)
        )
    ).all()
    products = [
        ProductTotal(
            product_id=row[0],
            product_name=row[1],
            base_quantity=int(row[2]),
            amount_minor=int(row[3]),
        )
        for row in product_rows
    ]
    return RunSummary(
        run=run,
        stops_total=int(stops_total),
        visited_count=int(counts[0]),
        skipped_count=int(counts[1]),
        sales_total_minor=sum(p.amount_minor for p in products),
        cash_collected_minor=int(counts[2]),
        products=products,
    )
