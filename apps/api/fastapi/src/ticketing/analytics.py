"""Printix organiser dashboard: live analytics, the scan list and the CSV export.

Every number is a SQL aggregate over ``ticket`` and ``scan_log`` (one query per
group, never one per row). Nothing here returns a barcode: a scan shows the
printed number of the ticket it matched, and a scan that matched no ticket shows
none. Time buckets follow the Grenada clock; Grenada has no daylight saving, so
five- and fifteen-minute buckets line up with UTC as well.
"""

import csv
import io
import logging
import time
import uuid
from collections import defaultdict
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from sqlalchemy import (
    ColumnElement,
    Row,
    Select,
    func,
    literal,
    literal_column,
    select,
    text,
    true,
    tuple_,
)
from sqlalchemy.ext.asyncio import AsyncSession

from src.database import async_session_factory
from src.exceptions import AppException
from src.utils.datetime import utc_now
from src.utils.timezones import DEFAULT_TIMEZONE, GRENADA

from . import service
from .constants import TicketingScanOutcome, TicketingTicketStatus
from .models import TicketingPairing, TicketingScanLog, TicketingTicket
from .schemas import (
    TicketingArrivalBucket,
    TicketingBusyPeriod,
    TicketingEventAnalytics,
    TicketingGateAnalytics,
    TicketingGatePhone,
    TicketingOfflineAnalytics,
    TicketingRefusalCount,
    TicketingScanItem,
    TicketingScanPage,
)

BUCKET = timedelta(minutes=5)
#: The chart shows at most this many five-minute periods (24 hours), the latest ones.
MAX_ARRIVAL_BUCKETS = 288
RATE_WINDOW = timedelta(minutes=10)
#: Gates (pairings) read for one event. An event holds at most 20 active codes.
MAX_PAIRINGS = 200
#: Rows per database round trip while the CSV streams, each trip on a session of its
#: own. Every trip sorts the rest of the event's log, so a small batch costs more in
#: all: 200,000 rows took 40 s at 500 a trip and 6 s at 5,000 (#2700).
EXPORT_BATCH = 5000

REFUSAL_REASONS: tuple[
    Literal["already_admitted", "void", "unknown", "event_closed"], ...
] = ("already_admitted", "void", "unknown", "event_closed")
#: One download holds at most this many scans, and the database may spend this long on it.
EXPORT_MAX_ROWS = 200_000
EXPORT_TIMEOUT_MS = 60_000
#: One download may take this long in all. ``stream_scans_csv`` checks it before each
#: batch and ``export_slots.ScansExport`` holds the whole send to it, so it also ends
#: a download whose client has stopped reading. A file that passes it is cut short
#: (no end line).
EXPORT_MAX_SECONDS = 600
#: The last line of a complete export: "# end,<rows> rows". The organiser screen checks it, then saves the file without it.
END_MARKER_PREFIX = "# end,"
EXPORT_COLUMNS = ("time", "gate", "printed_number", "outcome", "entry", "offline")
_FORMULA_LEADERS = ("=", "+", "-", "@", "\t", "\r")

logger = logging.getLogger(__name__)
_clock = time.monotonic

_ADMITTED = TicketingScanOutcome.ADMITTED.value
#: When a scan happened at the gate: the phone's time for an offline scan.
_HAPPENED_AT = func.coalesce(
    TicketingScanLog.offline_scanned_at, TicketingScanLog.scanned_at
)


@dataclass
class _GateTotals:
    scans: int = 0
    admitted: int = 0
    typed: int = 0
    last: datetime | None = None
    phones: list[TicketingGatePhone] = field(default_factory=list)


def _share(part: int, whole: int) -> float | None:
    return round(part / whole, 4) if whole else None


def _local_bucket_start() -> ColumnElement[datetime]:
    """The five-minute period of ``ticket.admitted_at`` on the Grenada clock (naive)."""
    utc = func.timezone(literal_column("'UTC'"), TicketingTicket.admitted_at)
    local = func.timezone(literal_column(f"'{DEFAULT_TIMEZONE}'"), utc)
    return func.date_bin(
        literal_column("INTERVAL '5 minutes'"),
        local,
        literal_column("TIMESTAMP '2000-01-01 00:00:00'"),
    )


def _bucket_to_utc(local_naive: datetime) -> datetime:
    return local_naive.replace(tzinfo=GRENADA).astimezone(UTC).replace(tzinfo=None)


def _arrival_series(counts: dict[datetime, int]) -> list[TicketingArrivalBucket]:
    if not counts:
        return []
    first, last = min(counts), max(counts)
    steps = int((last - first) / BUCKET) + 1
    first = max(first, last - BUCKET * (MAX_ARRIVAL_BUCKETS - 1))
    steps = min(steps, MAX_ARRIVAL_BUCKETS)
    return [
        TicketingArrivalBucket(
            starts_at=first + BUCKET * step,
            admitted=counts.get(first + BUCKET * step, 0),
        )
        for step in range(steps)
    ]


def _busiest(counts: dict[datetime, int], buckets: int) -> TicketingBusyPeriod | None:
    """The busiest run of ``buckets`` five-minute periods, the earliest on a tie.

    A run that starts on an empty period is never busier than the one starting at
    the next busy period, so only busy starts are tried."""
    best: tuple[int, datetime] | None = None
    for start in sorted(counts):
        total = sum(counts.get(start + BUCKET * step, 0) for step in range(buckets))
        if best is None or total > best[0]:
            best = (total, start)
    if best is None:
        return None
    return TicketingBusyPeriod(starts_at=best[1], minutes=buckets * 5, admitted=best[0])


async def _gates(
    session: AsyncSession, event_id: uuid.UUID, now: datetime, admitted_total: int
) -> list[TicketingGateAnalytics]:
    rows = (
        await session.execute(
            select(
                TicketingPairing.id,
                TicketingPairing.gate,
                TicketingPairing.revoked_at,
                TicketingPairing.expires_at,
                func.count(TicketingScanLog.id),
                func.count(TicketingScanLog.id).filter(
                    TicketingScanLog.outcome == _ADMITTED
                ),
                func.count(TicketingScanLog.id).filter(
                    TicketingScanLog.typed.is_(True)
                ),
                func.max(_HAPPENED_AT),
            )
            .select_from(TicketingPairing)
            .outerjoin(
                TicketingScanLog, TicketingScanLog.pairing_id == TicketingPairing.id
            )
            .where(TicketingPairing.event_id == event_id)
            .group_by(TicketingPairing.id)
            .order_by(
                TicketingPairing.gate, TicketingPairing.created_at, TicketingPairing.id
            )
            .limit(MAX_PAIRINGS)
        )
    ).all()
    by_gate: dict[str, _GateTotals] = defaultdict(_GateTotals)
    for pairing_id, gate, revoked_at, expires_at, scans, admitted, typed, last in rows:
        totals = by_gate[gate]
        totals.scans += int(scans)
        totals.admitted += int(admitted)
        totals.typed += int(typed)
        if last is not None and (totals.last is None or last > totals.last):
            totals.last = last
        totals.phones.append(
            TicketingGatePhone(
                id=pairing_id,
                last_scan_at=last,
                active=revoked_at is None and expires_at > now,
            )
        )
    return [
        TicketingGateAnalytics(
            gate=gate,
            admitted=totals.admitted,
            refused=totals.scans - totals.admitted,
            scans=totals.scans,
            typed_scans=totals.typed,
            typed_share=_share(totals.typed, totals.scans),
            admitted_share=_share(totals.admitted, admitted_total),
            last_scan_at=totals.last,
            phones=totals.phones,
        )
        for gate, totals in sorted(by_gate.items())
    ]


async def event_analytics(
    session: AsyncSession,
    event_id: uuid.UUID,
    *,
    organisation_id: str | None = None,
) -> TicketingEventAnalytics:
    """Everything the organiser dashboard shows for one event, in four queries.

    ``organisation_id`` as for ``service.get_event``: another organisation's event
    is "not found"."""
    event = await service.get_event(session, event_id, organisation_id=organisation_id)
    now = utc_now()
    tickets = (
        await session.execute(
            select(
                func.count(TicketingTicket.id).filter(
                    TicketingTicket.status == TicketingTicketStatus.VOID.value
                ),
                func.count(TicketingTicket.id).filter(
                    TicketingTicket.status == TicketingTicketStatus.VALID.value
                ),
                func.count(TicketingTicket.id).filter(
                    TicketingTicket.admitted_at.is_not(None)
                ),
                func.min(TicketingTicket.admitted_at),
                func.max(TicketingTicket.admitted_at),
                func.count(TicketingTicket.id).filter(
                    TicketingTicket.admitted_at > now - RATE_WINDOW,
                    TicketingTicket.admitted_at <= now,
                ),
            ).where(TicketingTicket.event_id == event.id)
        )
    ).one()
    void, valid, admitted = int(tickets[0]), int(tickets[1]), int(tickets[2])
    first_at, last_at, recent = tickets[3], tickets[4], int(tickets[5])

    bucket = _local_bucket_start().label("bucket")
    bucket_rows = (
        await session.execute(
            select(bucket, func.count(TicketingTicket.id))
            .where(
                TicketingTicket.event_id == event.id,
                TicketingTicket.admitted_at.is_not(None),
            )
            .group_by(bucket)
            .order_by(bucket)
        )
    ).all()
    counts = {_bucket_to_utc(start): int(count) for start, count in bucket_rows}

    log = (
        await session.execute(
            select(
                *[
                    func.count(TicketingScanLog.id).filter(
                        TicketingScanLog.outcome == reason
                    )
                    for reason in REFUSAL_REASONS
                ],
                func.count(TicketingScanLog.id).filter(
                    TicketingScanLog.offline_scanned_at.is_not(None),
                    TicketingScanLog.outcome == _ADMITTED,
                ),
                func.count(TicketingScanLog.id).filter(
                    TicketingScanLog.offline_scanned_at.is_not(None),
                    TicketingScanLog.outcome != _ADMITTED,
                ),
                func.max(
                    func.extract(
                        "epoch",
                        TicketingScanLog.scanned_at
                        - TicketingScanLog.offline_scanned_at,
                    )
                ).filter(
                    TicketingScanLog.offline_scanned_at.is_not(None),
                    TicketingScanLog.outcome == _ADMITTED,
                ),
            )
            .select_from(TicketingScanLog)
            .join(TicketingPairing, TicketingPairing.id == TicketingScanLog.pairing_id)
            .where(TicketingPairing.event_id == event.id)
        )
    ).one()
    refusal_counts = [int(value) for value in log[: len(REFUSAL_REASONS)]]
    synced_late, conflicts, delay = (
        int(log[len(REFUSAL_REASONS)]),
        int(log[len(REFUSAL_REASONS) + 1]),
        log[len(REFUSAL_REASONS) + 2],
    )

    return TicketingEventAnalytics(
        event=service.event_public(event),
        generated_at=now,
        timezone=DEFAULT_TIMEZONE,
        issued=valid + void,
        void=void,
        admitted=admitted,
        not_yet_in=valid - admitted,
        no_show_rate=_share(valid - admitted, valid),
        first_admission_at=first_at,
        last_admission_at=last_at,
        admitted_last_10_minutes=recent,
        entry_rate_per_minute=round(recent / (RATE_WINDOW.total_seconds() / 60), 2),
        arrivals=_arrival_series(counts),
        busiest_5_minutes=_busiest(counts, 1),
        busiest_15_minutes=_busiest(counts, 3),
        gates=await _gates(session, event.id, now, admitted),
        refusals=[
            TicketingRefusalCount(reason=reason, count=count)
            for reason, count in zip(REFUSAL_REASONS, refusal_counts, strict=True)
        ],
        offline=TicketingOfflineAnalytics(
            synced_late=synced_late,
            conflicts=conflicts,
            longest_delay_seconds=int(delay) if delay is not None else None,
        ),
    )


def _scans_select(event_id: uuid.UUID) -> Select[Any]:
    return (
        select(
            TicketingScanLog.id,
            _HAPPENED_AT.label("happened_at"),
            TicketingPairing.gate,
            TicketingTicket.printed_number,
            TicketingScanLog.outcome,
            TicketingScanLog.typed,
            TicketingScanLog.offline_scanned_at.is_not(None).label("offline"),
        )
        .select_from(TicketingScanLog)
        .join(TicketingPairing, TicketingPairing.id == TicketingScanLog.pairing_id)
        .outerjoin(TicketingTicket, TicketingTicket.id == TicketingScanLog.ticket_id)
        .where(TicketingPairing.event_id == event_id)
        .order_by(_HAPPENED_AT.desc(), TicketingScanLog.id)
    )


def _page_select(event_id: uuid.UUID, page: int, size: int) -> Select[Any]:
    """One page, newest first, read per gate phone from the (pairing, time) index.

    For each of the event's pairings (at most a few dozen) a lateral subquery takes
    that phone's newest ``page * size`` scans straight from
    ``scan_log_pairing_id_happened_at_idx``; the outer query merges those few rows and
    cuts the page. No scan outside the first pages is read or sorted."""
    newest = (
        select(
            TicketingScanLog.id.label("id"),
            _HAPPENED_AT.label("happened_at"),
            TicketingScanLog.ticket_id.label("ticket_id"),
            TicketingScanLog.outcome.label("outcome"),
            TicketingScanLog.typed.label("typed"),
            TicketingScanLog.offline_scanned_at.is_not(None).label("offline"),
        )
        .where(TicketingScanLog.pairing_id == TicketingPairing.id)
        .order_by(_HAPPENED_AT.desc(), TicketingScanLog.id.desc())
        .limit(page * size)
        .lateral("newest")
    )
    return (
        select(
            newest.c.id,
            newest.c.happened_at,
            TicketingPairing.gate,
            TicketingTicket.printed_number,
            newest.c.outcome,
            newest.c.typed,
            newest.c.offline,
        )
        .select_from(TicketingPairing)
        .join(newest, true())
        .outerjoin(TicketingTicket, TicketingTicket.id == newest.c.ticket_id)
        .where(TicketingPairing.event_id == event_id)
        .order_by(newest.c.happened_at.desc(), newest.c.id.desc())
        .offset((page - 1) * size)
        .limit(size)
    )


async def list_scans(
    session: AsyncSession,
    event_id: uuid.UUID,
    *,
    page: int,
    size: int,
    organisation_id: str | None = None,
) -> TicketingScanPage:
    """Scans of one event, newest first, one page. No barcode is read or returned."""
    event = await service.get_event(session, event_id, organisation_id=organisation_id)
    total = int(
        await session.scalar(
            select(func.count(TicketingScanLog.id))
            .join(TicketingPairing, TicketingPairing.id == TicketingScanLog.pairing_id)
            .where(TicketingPairing.event_id == event.id)
        )
        or 0
    )
    rows = (await session.execute(_page_select(event.id, page, size))).all()
    return TicketingScanPage(
        items=[
            TicketingScanItem(
                id=scan_id,
                scanned_at=happened,
                gate=gate,
                printed_number=printed,
                outcome=TicketingScanOutcome(outcome),
                typed=bool(typed),
                offline=bool(offline),
            )
            for scan_id, happened, gate, printed, outcome, typed, offline in rows
        ],
        total=total,
        page=page,
        size=size,
    )


def csv_cell(value: object) -> str:
    """Text for one CSV cell. A cell a spreadsheet could read as a formula gets a
    leading apostrophe, so a ticket number or a gate name cannot run anything."""
    cell = "" if value is None else str(value)
    # Spreadsheets skip leading spaces before reading a formula, so look past them.
    if cell.startswith(_FORMULA_LEADERS) or cell.lstrip().startswith(_FORMULA_LEADERS):
        return f"'{cell}"
    return cell


def _csv_chunk(rows: list[tuple[object, ...]]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    for row in rows:
        writer.writerow([csv_cell(cell) for cell in row])
    return buffer.getvalue()


def export_filename(event_id: uuid.UUID, event_date: object) -> str:
    return f"ticketing-scans-{event_date}-{str(event_id)[:8]}.csv"


async def prepare_export(session: AsyncSession, event_id: uuid.UUID) -> int:
    """Before the first byte: bound the export's database time and count its rows.

    ``SET LOCAL`` lasts for this request's transaction only. An event with more scans
    than ``EXPORT_MAX_ROWS`` is refused with a clear message, so no one waits on (or
    receives) a file that could not be finished."""
    await session.execute(text(f"SET LOCAL statement_timeout = {EXPORT_TIMEOUT_MS}"))
    total = int(
        await session.scalar(
            select(func.count(TicketingScanLog.id))
            .join(TicketingPairing, TicketingPairing.id == TicketingScanLog.pairing_id)
            .where(TicketingPairing.event_id == event_id)
        )
        or 0
    )
    if total > EXPORT_MAX_ROWS:
        raise AppException(
            f"This event has {total} scans, more than the {EXPORT_MAX_ROWS} one "
            "download can hold. Ask Barrels for a full export.",
            413,
        )
    return total


def end_marker(rows: int) -> str:
    """The last line of a complete export. A file without it was cut short."""
    return f"{END_MARKER_PREFIX}{rows} rows\r\n"


async def _export_batch(
    event_id: uuid.UUID, after: tuple[datetime, uuid.UUID] | None, limit: int
) -> list[Row[Any]]:
    """The next ``limit`` scans after the row ``after``, oldest first, read on a
    session of its own that is closed (connection back in the pool) on return."""
    statement = (
        _scans_select(event_id)
        .order_by(None)
        .order_by(_HAPPENED_AT, TicketingScanLog.id)
        .limit(limit)
    )
    if after is not None:
        statement = statement.where(
            tuple_(_HAPPENED_AT, TicketingScanLog.id)
            > tuple_(literal(after[0]), literal(after[1]))
        )
    async with async_session_factory() as session:
        await session.execute(
            text(f"SET LOCAL statement_timeout = {EXPORT_TIMEOUT_MS}")
        )
        return list((await session.execute(statement)).all())


async def stream_scans_csv(event_id: uuid.UUID) -> AsyncIterator[str]:
    """The scan log as CSV text in batches, oldest first.

    Columns: time (Grenada clock, with its offset), gate, printed number, outcome,
    entry (scanned or typed) and offline (yes when synced late). The caller checks
    the event first, so a missing or foreign event is refused before any byte.

    Each batch is read by ``_export_batch`` and sent only after its connection is
    back in the pool, so a slow download holds no connection (#2700). Batches
    follow one another by the sort key (time at the gate, then id), which is unique
    and does not change once a scan is logged. So every scan that was in the log
    when the export began is in the file exactly once, in order. A scan logged
    while the export runs is in the file only if it sorts after the last row
    already read: a live scan does, an offline scan synced late with an earlier
    gate time does not.

    The file is cut short, with no end line, when the log outgrows
    ``EXPORT_MAX_ROWS`` while it is read or the export passes
    ``EXPORT_MAX_SECONDS``."""
    yield _csv_chunk([EXPORT_COLUMNS])
    started = _clock()
    written = 0
    after: tuple[datetime, uuid.UUID] | None = None
    complete = False
    while True:
        # Read before every batch and once more before the end line, so a file
        # that took longer than the cap never ends with it.
        if _clock() - started >= EXPORT_MAX_SECONDS:
            logger.warning(
                "printix scans export cut short at the time limit: event=%s rows=%s",
                event_id,
                written,
            )
            return
        if complete:
            break
        room = EXPORT_MAX_ROWS - written
        # One row more than the cap allows shows that the log has outgrown it.
        limit = min(EXPORT_BATCH, room + 1)
        rows = await _export_batch(event_id, after, limit)
        batch = rows[:room]
        if batch:
            written += len(batch)
            after = (batch[-1][1], batch[-1][0])
            yield _csv_chunk(
                [
                    (
                        happened.replace(tzinfo=UTC)
                        .astimezone(GRENADA)
                        .isoformat(timespec="seconds"),
                        gate,
                        printed,
                        outcome,
                        "typed" if typed else "scanned",
                        "yes" if offline else "no",
                    )
                    for _, happened, gate, printed, outcome, typed, offline in batch
                ]
            )
        if len(rows) > room:
            logger.warning(
                "printix scans export cut short at the row limit: event=%s rows=%s",
                event_id,
                written,
            )
            return
        complete = len(rows) < limit
    yield end_marker(written)
