"""Scans exports built in the worker, handed back as a short-lived link (#3061).

The streaming route (``analytics.stream_scans_csv``) is cut by the edge: Cloudflare
drops a response silent for 100 s and the Traefik entrypoint cuts any response at
120 s. A large export is therefore a job. ``request_export`` writes a ``queued``
``TicketingScanExport`` row (the request commits at once); the worker job
``build_scan_exports`` (``jobs.py``) claims a row, builds the same CSV the stream
produces, stores it in object storage and marks the row ``ready``. ``export_view``
answers the organiser's polling with a presigned GET link that lives
``SCAN_EXPORT_LINK_SECONDS``; the file itself is deleted after
``SCAN_EXPORT_FILE_TTL``.

The row is durable in Postgres, like CAP's publish jobs: a claim is one
``FOR UPDATE SKIP LOCKED`` transaction, so two workers never build one export, and a
build that dies is failed after ``SCAN_EXPORT_STALE_AFTER`` and never put back, so no
half-built file is ever served.

Personal data: none. The CSV has printed numbers only and lives under a key made of
the organisation and export ids. Logs carry ids, counts and exception class names,
never a message.
"""

import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from fastapi import status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.database import async_session_factory
from src.exceptions import AppException
from src.storage import service as storage
from src.utils.datetime import utc_now

from . import analytics, constants, transitions
from .constants import TicketingScanExportFailure as Failure
from .constants import TicketingScanExportStatus as Status
from .exceptions import TicketingNotFound
from .models import TicketingEvent, TicketingScanExport
from .schemas import TicketingScanExportPublic

logger = logging.getLogger(__name__)

_ACTIVE = (Status.QUEUED.value, Status.BUILDING.value)
#: Exports finished (or given up) per run of the sweep and the delete steps.
_SWEEP_BATCH = 50


def object_key(organisation_id: str, export_id: uuid.UUID) -> str:
    """Where the file lives: under its organisation, a name nobody can guess."""
    return f"ticketing/scan-exports/{organisation_id}/{export_id}.csv"


def _not_configured() -> AppException:
    return AppException(
        "Large exports are not available right now",
        status.HTTP_503_SERVICE_UNAVAILABLE,
    )


def _too_many() -> AppException:
    return AppException(
        "Too many exports at once; wait for one to finish",
        status.HTTP_429_TOO_MANY_REQUESTS,
    )


async def request_export(
    session: AsyncSession,
    *,
    event: TicketingEvent,
    organisation_id: str,
    user_id: uuid.UUID,
) -> TicketingScanExport:
    """Queue an export of ``event`` (already checked to be the organisation's).

    The same event with an export already waiting or being built returns that export
    instead of a second one. The row count is checked first (``prepare_export``), so an
    event over ``EXPORT_MAX_ROWS`` is 413 now, not a failure later. Commits."""
    if not storage.storage_service.is_configured:
        raise _not_configured()
    existing = await session.scalar(
        select(TicketingScanExport)
        .where(
            TicketingScanExport.event_id == event.id,
            TicketingScanExport.organisation_id == organisation_id,
            TicketingScanExport.status.in_(_ACTIVE),
        )
        .order_by(TicketingScanExport.created_at.desc())
        .limit(1)
    )
    if existing is not None:
        return existing
    waiting = int(
        await session.scalar(
            select(func.count(TicketingScanExport.id)).where(
                TicketingScanExport.requested_by == user_id,
                TicketingScanExport.status.in_(_ACTIVE),
            )
        )
        or 0
    )
    if waiting >= constants.SCAN_EXPORTS_ACTIVE_PER_ORGANISER:
        raise _too_many()
    in_organisation = int(
        await session.scalar(
            select(func.count(TicketingScanExport.id)).where(
                TicketingScanExport.organisation_id == organisation_id,
                TicketingScanExport.status.in_(_ACTIVE),
            )
        )
        or 0
    )
    if in_organisation >= constants.SCAN_EXPORTS_ACTIVE_PER_ORGANISATION:
        raise _too_many()
    await analytics.prepare_export(session, event.id)
    now = utc_now()
    export = TicketingScanExport(
        id=uuid.uuid4(),
        event_id=event.id,
        organisation_id=organisation_id,
        requested_by=user_id,
        created_at=now,
        updated_at=now,
    )
    session.add(export)
    await session.commit()
    return export


async def get_export(
    session: AsyncSession,
    *,
    export_id: uuid.UUID,
    event_id: uuid.UUID,
    organisation_id: str,
) -> TicketingScanExport:
    """The export, looked up through its event and organisation in SQL: another
    organisation's export, another event's and a missing one are all 404."""
    export = await session.scalar(
        select(TicketingScanExport).where(
            TicketingScanExport.id == export_id,
            TicketingScanExport.event_id == event_id,
            TicketingScanExport.organisation_id == organisation_id,
        )
    )
    if export is None:
        raise TicketingNotFound("Export not found")
    return export


def _filename(event: TicketingEvent) -> str:
    return analytics.export_filename(event.id, event.event_date)


def export_view(
    export: TicketingScanExport, event: TicketingEvent, *, now: datetime | None = None
) -> TicketingScanExportPublic:
    """The public shape. A ready export gets a fresh presigned link; one past its
    ``expires_at`` is reported ``expired`` and gets none, even before the sweep has
    deleted the file."""
    moment = now or utc_now()
    current = export.status
    if (
        current == Status.READY.value
        and export.expires_at is not None
        and export.expires_at <= moment
    ):
        current = Status.EXPIRED.value
    url: str | None = None
    link_seconds: int | None = None
    if current == Status.READY.value and export.object_key:
        link_seconds = constants.SCAN_EXPORT_LINK_SECONDS
        if export.expires_at is not None:
            link_seconds = max(
                1,
                min(link_seconds, int((export.expires_at - moment).total_seconds())),
            )
        url = storage.storage_service.presigned_download_url(
            export.object_key,
            expires_in=link_seconds,
            filename=_filename(event),
            content_type="text/csv; charset=utf-8",
        )
    return TicketingScanExportPublic(
        id=export.id,
        event_id=export.event_id,
        status=Status(current),
        failure=Failure(export.failure) if export.failure else None,
        requested_at=export.created_at,
        row_count=export.row_count if current == Status.READY.value else None,
        expires_at=export.expires_at,
        download_url=url,
        download_url_expires_in=link_seconds,
    )


# --- Worker side ------------------------------------------------------------


@dataclass(frozen=True)
class _Claim:
    export_id: uuid.UUID
    event_id: uuid.UUID
    organisation_id: str


#: Held for the length of a claim so two workers cannot both find no build running.
_CLAIM_LOCK = 3061_0001


async def _claim_next(*, now: datetime | None = None) -> _Claim | None:
    """Move the oldest queued export to ``building`` and commit, unless a build is
    already running (a row ``building`` that is not yet stuck): the cron fires every
    30 s, a build may take 10 minutes, and builds must not pile up in the worker's
    job slots. A transaction-level advisory lock makes the check and the claim one
    step across workers. The object key is written with the claim, so a file that
    reaches storage is always findable by the sweep."""
    moment = now or utc_now()
    async with async_session_factory() as session:
        await session.execute(select(func.pg_advisory_xact_lock(_CLAIM_LOCK)))
        running = await session.scalar(
            select(TicketingScanExport.id)
            .where(
                TicketingScanExport.status == Status.BUILDING.value,
                TicketingScanExport.updated_at
                >= moment - constants.SCAN_EXPORT_STALE_AFTER,
            )
            .limit(1)
        )
        if running is not None:
            return None
        export = await session.scalar(
            select(TicketingScanExport)
            .where(TicketingScanExport.status == Status.QUEUED.value)
            .order_by(TicketingScanExport.created_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if export is None:
            return None
        transitions.move_export(export, Status.BUILDING)
        export.object_key = object_key(export.organisation_id, export.id)
        claim = _Claim(export.id, export.event_id, export.organisation_id)
        await session.commit()
        return claim


async def _finish(
    export_id: uuid.UUID,
    *,
    failure: Failure | None = None,
    key: str | None = None,
    rows: int | None = None,
    size: int | None = None,
) -> None:
    async with async_session_factory() as session:
        export = await session.get(TicketingScanExport, export_id, with_for_update=True)
        if export is None or export.status != Status.BUILDING.value:
            return
        if failure is not None:
            transitions.move_export(export, Status.FAILED)
            export.failure = failure.value
        else:
            transitions.move_export(export, Status.READY)
            export.object_key = key
            export.row_count = rows
            export.byte_size = size
            export.expires_at = utc_now() + constants.SCAN_EXPORT_FILE_TTL
        await session.commit()


def _rows_in(text: str) -> int | None:
    """The row count on the file's end line, or None when the file has none: a file
    cut short (the row or time cap) is never stored."""
    if not text.endswith(" rows\r\n"):
        return None
    last = text.rsplit("\r\n", 2)[-2]
    if not last.startswith(analytics.END_MARKER_PREFIX):
        return None
    try:
        return int(last[len(analytics.END_MARKER_PREFIX) :].split(" ", 1)[0])
    except ValueError:
        return None


async def _build(claim: _Claim) -> None:
    pieces: list[str] = []
    async for piece in analytics.stream_scans_csv(claim.event_id):
        pieces.append(piece)
    text = "".join(pieces)
    rows = _rows_in(text)
    if rows is None:
        await _finish(claim.export_id, failure=Failure.INCOMPLETE)
        return
    # The end line proves the file is whole; the stored file is a plain CSV without it (#3213).
    body = text[: text.rindex(analytics.END_MARKER_PREFIX)].encode("utf-8")
    key = object_key(claim.organisation_id, claim.export_id)
    try:
        await run_in_threadpool(
            storage.storage_service.put_object,
            key,
            body,
            content_type="text/csv; charset=utf-8",
        )
    except Exception as error:
        logger.error(
            "Scans export could not be stored: export=%s error=%s",
            claim.export_id,
            type(error).__name__,
        )
        await _finish(claim.export_id, failure=Failure.STORAGE)
        return
    await _finish(claim.export_id, key=key, rows=rows, size=len(body))


async def build_next() -> bool:
    """Build one queued export. False when none was waiting. Any error ends that
    export as ``failed``; it never leaves it ``building``."""
    claim = await _claim_next()
    if claim is None:
        return False
    try:
        await _build(claim)
    except Exception as error:
        logger.error(
            "Scans export failed: export=%s error=%s",
            claim.export_id,
            type(error).__name__,
        )
        await _finish(claim.export_id, failure=Failure.UNEXPECTED)
    return True


async def fail_stale(*, now: datetime | None = None) -> int:
    """Fail builds whose worker died (nothing moved for ``SCAN_EXPORT_STALE_AFTER``)."""
    moment = now or utc_now()
    cutoff = moment - constants.SCAN_EXPORT_STALE_AFTER
    failed = 0
    async with async_session_factory() as session:
        rows = (
            await session.scalars(
                select(TicketingScanExport)
                .where(
                    TicketingScanExport.status == Status.BUILDING.value,
                    TicketingScanExport.updated_at < cutoff,
                )
                .limit(_SWEEP_BATCH)
                .with_for_update(skip_locked=True)
            )
        ).all()
        for export in rows:
            transitions.move_export(export, Status.FAILED)
            export.failure = Failure.INTERRUPTED.value
            failed += 1
        await session.commit()
    return failed


async def expire_files(
    *,
    now: datetime | None = None,
    delete_object: Callable[[str], None] | None = None,
) -> int:
    """Delete the stored file of every export past ``expires_at`` and mark it
    ``expired``. A file that cannot be deleted keeps its row ``ready`` (so no link is
    handed out, ``export_view`` checks the time) and is tried again next run. Rows
    finished more than ``SCAN_EXPORT_ROW_RETENTION`` ago are then deleted."""
    moment = now or utc_now()
    remove = delete_object or storage.storage_service.delete_object
    expired = 0
    async with async_session_factory() as session:
        rows = (
            await session.scalars(
                select(TicketingScanExport)
                .where(
                    TicketingScanExport.status == Status.READY.value,
                    TicketingScanExport.expires_at <= moment,
                )
                .limit(_SWEEP_BATCH)
                .with_for_update(skip_locked=True)
            )
        ).all()
        for export in rows:
            try:
                if export.object_key:
                    await run_in_threadpool(remove, export.object_key)
            except Exception as error:
                logger.error(
                    "Scans export file could not be deleted: export=%s error=%s",
                    export.id,
                    type(error).__name__,
                )
                continue
            transitions.move_export(export, Status.EXPIRED)
            expired += 1
        # Failed rows may still own a file (the job died after the upload, or the
        # upload half-finished). Delete it, then forget the key.
        orphans = (
            await session.scalars(
                select(TicketingScanExport)
                .where(
                    TicketingScanExport.status == Status.FAILED.value,
                    TicketingScanExport.object_key.is_not(None),
                )
                .limit(_SWEEP_BATCH)
                .with_for_update(skip_locked=True)
            )
        ).all()
        for export in orphans:
            try:
                await run_in_threadpool(remove, str(export.object_key))
            except Exception as error:
                logger.error(
                    "Scans export file could not be deleted: export=%s error=%s",
                    export.id,
                    type(error).__name__,
                )
                continue
            export.object_key = None
        await session.execute(
            delete(TicketingScanExport).where(
                TicketingScanExport.status.in_(
                    (Status.FAILED.value, Status.EXPIRED.value)
                ),
                TicketingScanExport.updated_at
                < moment - constants.SCAN_EXPORT_ROW_RETENTION,
            )
        )
        await session.commit()
    return expired
