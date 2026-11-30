"""External ICS calendars: a provider's busy time from another system (issue #1977).

A business that already uses another booking tool keeps that tool's calendar for
each provider. The business gives Barrels Bookings the calendar's https address;
the worker reads it every 15 minutes and stores the busy periods, which availability
subtracts exactly like time off. Nothing from the calendar is stored except the
busy times: no title, description, location or attendee.

Trust rules:

- The address is a secret token. It is stored as given, never logged, never sent to
  Sentry and never echoed back (responses show the host only, see ``mask_url``).
- Every fetch goes through the outbound guard: https only, no credentials, every
  resolved address public (``src.webhooks_out.ssrf``), connection pinned to the
  checked address, redirects refused, a fixed timeout and a size cap
  (``src.cap.safe_fetch``). The fetch never runs inside a database transaction.
- A failed read keeps the last known busy periods and records a short error code.
  Availability keeps subtracting them, and Studio shows the feed as ``stale``. A
  stale feed is never treated as all free.
"""

import asyncio
import logging
import uuid
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from urllib.parse import urlsplit

import httpx
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.cap.exceptions import CapImportError
from src.cap.safe_fetch import fetch_pinned
from src.utils.datetime import utc_now
from src.utils.timezones import zone
from src.webhooks_out import ssrf

from . import ics_reader
from .exceptions import (
    BookingConflictError,
    BookingNotFoundError,
    BookingValidationError,
)
from .models import (
    BookingProfile,
    ExternalBusyPeriod,
    ExternalCalendarFeed,
    Provider,
)

# httpx logs every request line, with its full URL, at INFO. A feed URL is a secret
# token, so httpx's own request lines stay at WARNING for the whole process.
logging.getLogger("httpx").setLevel(logging.WARNING)

MAX_FEED_BYTES = 2 * 1024 * 1024
#: Busy time is read from one day ago to this far ahead: beyond the longest booking
#: horizon (365 days) plus a month, so no bookable day lacks its busy time.
HORIZON_BEFORE = timedelta(days=1)
HORIZON_AFTER = timedelta(days=400)
#: "Refresh now" is refused this soon after the last attempt.
REFRESH_COOLDOWN = timedelta(minutes=1)
WORKER_CONCURRENCY = 5

#: Short error codes stored in ``last_error``. Never the remote text.
ERROR_UNSAFE_URL = "unsafe_url"
ERROR_FETCH_FAILED = "fetch_failed"
ERROR_NOT_CALENDAR = "not_calendar"


class FeedFetchError(Exception):
    """The feed could not be read; ``code`` is the short error code to record."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class FeedView:
    """What Studio may see of a feed: the masked address and the stale flag."""

    id: uuid.UUID
    provider_id: uuid.UUID
    url_masked: str
    enabled: bool
    stale_after_minutes: int
    last_attempt_at: datetime | None
    last_success_at: datetime | None
    last_error: str | None
    recurring_skipped: int
    stale: bool
    created_at: datetime


@dataclass(frozen=True)
class _Target:
    """What the worker needs to read one feed. ``url`` is kept out of ``repr``."""

    feed_id: uuid.UUID
    url: str = field(repr=False)
    zone_name: str


def mask_url(url: str) -> str:
    """The https host and nothing else: the path and query are secrets."""
    host = urlsplit(url).hostname or "unknown-host"
    return f"https://{host}/…"


def is_stale(feed: ExternalCalendarFeed, now: datetime) -> bool:
    """An enabled feed whose last success is older than its window, or never was."""
    if not feed.enabled:
        return False
    if feed.last_success_at is None:
        return True
    return now - feed.last_success_at > timedelta(minutes=feed.stale_after_minutes)


def to_view(feed: ExternalCalendarFeed, now: datetime | None = None) -> FeedView:
    return FeedView(
        id=feed.id,
        provider_id=feed.provider_id,
        url_masked=mask_url(feed.url),
        enabled=feed.enabled,
        stale_after_minutes=feed.stale_after_minutes,
        last_attempt_at=feed.last_attempt_at,
        last_success_at=feed.last_success_at,
        last_error=feed.last_error,
        recurring_skipped=feed.recurring_skipped,
        stale=is_stale(feed, now or utc_now()),
        created_at=feed.created_at,
    )


def _check_shape(url: str) -> None:
    """Shape only, no network: a bad address is refused when it is saved."""
    try:
        ssrf.parse_url(url)
    except ssrf.UnsafeTargetError as exc:
        raise BookingValidationError(str(exc)) from None


async def get_feed(
    session: AsyncSession, feed_id: uuid.UUID, *, organisation_id: str
) -> ExternalCalendarFeed:
    feed = await session.scalar(
        select(ExternalCalendarFeed).where(
            ExternalCalendarFeed.id == feed_id,
            ExternalCalendarFeed.organisation_id == organisation_id,
        )
    )
    if feed is None:
        raise BookingNotFoundError("External calendar")
    return feed


async def list_feeds(
    session: AsyncSession, organisation_id: str, now: datetime | None = None
) -> list[FeedView]:
    rows = await session.scalars(
        select(ExternalCalendarFeed)
        .where(ExternalCalendarFeed.organisation_id == organisation_id)
        .order_by(ExternalCalendarFeed.created_at)
    )
    return [to_view(feed, now) for feed in rows]


async def create_feed(
    session: AsyncSession,
    *,
    organisation_id: str,
    created_by: uuid.UUID,
    provider_id: uuid.UUID,
    url: str,
    enabled: bool,
    stale_after_minutes: int,
) -> ExternalCalendarFeed:
    provider = await session.scalar(
        select(Provider.id).where(
            Provider.id == provider_id, Provider.organisation_id == organisation_id
        )
    )
    if provider is None:
        raise BookingNotFoundError("Provider")
    _check_shape(url)
    existing = await session.scalar(
        select(ExternalCalendarFeed.id).where(
            ExternalCalendarFeed.provider_id == provider_id
        )
    )
    if existing is not None:
        raise BookingConflictError("This provider already has an external calendar")
    now = utc_now()
    feed = ExternalCalendarFeed(
        organisation_id=organisation_id,
        provider_id=provider_id,
        url=url.strip(),
        enabled=enabled,
        stale_after_minutes=stale_after_minutes,
        created_by=created_by,
        created_at=now,
        updated_at=now,
        recurring_skipped=0,
    )
    session.add(feed)
    await session.flush()
    return feed


async def update_feed(
    session: AsyncSession,
    feed_id: uuid.UUID,
    *,
    organisation_id: str,
    enabled: bool | None,
    stale_after_minutes: int | None,
) -> ExternalCalendarFeed:
    feed = await get_feed(session, feed_id, organisation_id=organisation_id)
    if enabled is not None:
        feed.enabled = enabled
    if stale_after_minutes is not None:
        feed.stale_after_minutes = stale_after_minutes
    feed.updated_at = utc_now()
    await session.flush()
    return feed


async def delete_feed(
    session: AsyncSession, feed_id: uuid.UUID, *, organisation_id: str
) -> None:
    feed = await get_feed(session, feed_id, organisation_id=organisation_id)
    await session.delete(feed)
    await session.flush()


async def _fetch_body(url: str, client: httpx.AsyncClient) -> bytes:
    """GET the feed through the outbound guard. Raises ``FeedFetchError``."""
    try:
        _, addresses = await ssrf.check_url(url)
    except ssrf.UnsafeTargetError:
        raise FeedFetchError(ERROR_UNSAFE_URL) from None
    try:
        fetched = await fetch_pinned(
            client, url, address=addresses[0], max_bytes=MAX_FEED_BYTES
        )
    except CapImportError:
        # The guard's message can name the URL's parts: never pass it on.
        raise FeedFetchError(ERROR_FETCH_FAILED) from None
    return fetched.body


def _read_busy(body: bytes, zone_name: str, now: datetime) -> ics_reader.FeedReading:
    try:
        return ics_reader.read_busy(
            body,
            zone=zone(zone_name),
            window_start=now - HORIZON_BEFORE,
            window_end=now + HORIZON_AFTER,
        )
    except ics_reader.IcsReadError:
        raise FeedFetchError(ERROR_NOT_CALENDAR) from None


async def _read_feed(
    target: _Target, client: httpx.AsyncClient, now: datetime
) -> ics_reader.FeedReading:
    """Fetch and parse with no database session open. Raises ``FeedFetchError``."""
    body = await _fetch_body(target.url, client)
    return _read_busy(body, target.zone_name, now)


async def _store_result(
    session: AsyncSession,
    feed_id: uuid.UUID,
    *,
    reading: ics_reader.FeedReading | None,
    error: str | None,
    now: datetime,
) -> None:
    """Record one attempt. Busy periods are replaced only on success, in one transaction."""
    feed = await session.get(ExternalCalendarFeed, feed_id)
    if feed is None:
        return  # deleted while it was being read
    feed.last_attempt_at = now
    if reading is None:
        feed.last_error = error
    else:
        feed.last_success_at = now
        feed.last_error = None
        feed.recurring_skipped = reading.recurring_skipped
        await session.execute(
            delete(ExternalBusyPeriod).where(ExternalBusyPeriod.feed_id == feed_id)
        )
        session.add_all(
            ExternalBusyPeriod(feed_id=feed_id, starts_at=start, ends_at=end)
            for start, end in reading.busy
        )
    await session.flush()


async def refresh_one(
    session: AsyncSession,
    feed: ExternalCalendarFeed,
    *,
    http_client: httpx.AsyncClient,
    now: datetime | None = None,
) -> FeedView:
    """Refresh now for one feed, with a short cooldown. The route commits."""
    moment = now or utc_now()
    if feed.last_attempt_at and moment - feed.last_attempt_at < REFRESH_COOLDOWN:
        raise BookingConflictError("This calendar was refreshed a moment ago")
    zone_name = await session.scalar(
        select(BookingProfile.timezone).where(
            BookingProfile.organisation_id == feed.organisation_id
        )
    )
    target = _Target(feed.id, feed.url, zone_name or "America/Grenada")
    try:
        reading = await _read_feed(target, http_client, moment)
        await _store_result(session, feed.id, reading=reading, error=None, now=moment)
    except FeedFetchError as exc:
        await _store_result(session, feed.id, reading=None, error=exc.code, now=moment)
    await session.refresh(feed)
    return to_view(feed, moment)


SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


async def _targets(session_factory: SessionFactory) -> list[_Target]:
    async with session_factory() as session:
        rows = await session.execute(
            select(
                ExternalCalendarFeed.id,
                ExternalCalendarFeed.url,
                BookingProfile.timezone,
            )
            .outerjoin(
                BookingProfile,
                BookingProfile.organisation_id == ExternalCalendarFeed.organisation_id,
            )
            .where(ExternalCalendarFeed.enabled.is_(True))
        )
        return [
            _Target(feed_id, url, timezone or "America/Grenada")
            for feed_id, url, timezone in rows.all()
        ]


async def refresh_due_feeds(
    session_factory: SessionFactory,
    *,
    http_client: httpx.AsyncClient,
    now: datetime | None = None,
) -> int:
    """Read every enabled feed (ARQ ``refresh_external_calendars``). Returns successes.

    Each feed is read with no session open, then stored in its own short
    transaction, so one slow or broken feed never holds up the others.
    """
    moment = now or utc_now()
    targets = await _targets(session_factory)
    gate = asyncio.Semaphore(WORKER_CONCURRENCY)

    async def one(target: _Target) -> bool:
        async with gate:
            error: str | None = None
            try:
                reading = await _read_feed(target, http_client, moment)
            except FeedFetchError as exc:
                reading, error = None, exc.code
            async with session_factory() as session:
                await _store_result(
                    session, target.feed_id, reading=reading, error=error, now=moment
                )
                await session.commit()
            return reading is not None

    results = await asyncio.gather(*(one(target) for target in targets))
    return sum(results)


async def busy_exceptions(
    session: AsyncSession,
    provider_ids: list[uuid.UUID],
    *,
    window_start: datetime,
    window_end: datetime,
) -> list[tuple[uuid.UUID, datetime, datetime]]:
    """Stored busy periods of enabled feeds, as ``(provider_id, start, end)``.

    Availability subtracts these as time off. A stale feed still counts: its last
    known busy time is kept rather than dropped (Studio shows it as stale).
    """
    if not provider_ids:
        return []
    rows = await session.execute(
        select(
            ExternalCalendarFeed.provider_id,
            ExternalBusyPeriod.starts_at,
            ExternalBusyPeriod.ends_at,
        )
        .join(
            ExternalCalendarFeed, ExternalCalendarFeed.id == ExternalBusyPeriod.feed_id
        )
        .where(
            ExternalCalendarFeed.provider_id.in_(provider_ids),
            ExternalCalendarFeed.enabled.is_(True),
            ExternalBusyPeriod.starts_at < window_end,
            ExternalBusyPeriod.ends_at > window_start,
        )
    )
    return [(row.provider_id, row.starts_at, row.ends_at) for row in rows]


def client() -> httpx.AsyncClient:
    """A client that ignores proxy environment variables for feed reads."""
    return httpx.AsyncClient(trust_env=False)
