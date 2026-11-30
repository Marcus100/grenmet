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
  checked address, redirects refused, a per-read timeout, a total deadline and a
  size cap (``src.cap.safe_fetch``). No database transaction is open during a fetch.
- A failed read keeps the last known busy periods and records a short error code.
  Availability keeps subtracting them, and Studio shows the feed as ``stale``. A
  stale feed is never treated as all free.
- One feed's failure never stops the others in the same worker run.
"""

import asyncio
import logging
import time
import uuid
from collections import defaultdict
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from urllib.parse import urlsplit

import httpx
from sqlalchemy import delete, func, or_, select, update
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
    ExternalCalendarLimitError,
)
from .models import (
    BookingProfile,
    ExternalBusyPeriod,
    ExternalCalendarFeed,
    Provider,
)

logger = logging.getLogger(__name__)

# httpx logs every request line, with its full URL, at INFO. A feed URL is a secret
# token, so httpx's own request lines stay at WARNING for the whole process.
logging.getLogger("httpx").setLevel(logging.WARNING)

MAX_FEED_BYTES = 2 * 1024 * 1024
#: Total time for one feed read, from connect to the last byte (httpx's own timeout
#: is per read, so it does not bound a slow-drip response).
FETCH_DEADLINE_SECONDS = 20.0
#: No new feed read starts after this many seconds into a run. The worker job times out
#: at 300 s; a feed left for the next run is read then (oldest first).
RUN_BUDGET_SECONDS = 240.0
#: Busy time is read from one day ago to this far ahead: beyond the longest booking
#: horizon (365 days) plus a month, so no bookable day lacks its busy time.
HORIZON_BEFORE = timedelta(days=1)
HORIZON_AFTER = timedelta(days=400)
#: "Refresh now" is refused this soon after the last attempt.
REFRESH_COOLDOWN = timedelta(minutes=1)
MAX_FEEDS_PER_ORGANISATION = 50
WORKER_CONCURRENCY = 5
DEFAULT_ZONE = "America/Grenada"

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
class RefreshClaim:
    """A refresh attempt won by ``claim_refresh``. ``url`` is kept out of ``repr``."""

    feed_id: uuid.UUID
    url: str = field(repr=False)
    zone_name: str


@dataclass(frozen=True)
class ReadOutcome:
    """The result of reading one feed, before it is stored."""

    reading: ics_reader.FeedReading | None
    error: str | None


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
    count = await session.scalar(
        select(func.count())
        .select_from(ExternalCalendarFeed)
        .where(ExternalCalendarFeed.organisation_id == organisation_id)
    )
    if (count or 0) >= MAX_FEEDS_PER_ORGANISATION:
        raise ExternalCalendarLimitError(MAX_FEEDS_PER_ORGANISATION)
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


async def claim_refresh(
    session: AsyncSession,
    feed_id: uuid.UUID,
    *,
    organisation_id: str,
    now: datetime | None = None,
) -> RefreshClaim:
    """Win the right to read a feed now, atomically, before any network call.

    One UPDATE sets ``last_attempt_at`` only when the cooldown has passed, so two
    concurrent requests cannot both win: the second waits on the row lock and then
    matches nothing. The caller commits right after, so no transaction is open
    while the feed is fetched.
    """
    moment = now or utc_now()
    zone_name = await session.scalar(
        select(BookingProfile.timezone).where(
            BookingProfile.organisation_id == organisation_id
        )
    )
    claimed = (
        await session.execute(
            update(ExternalCalendarFeed)
            .where(
                ExternalCalendarFeed.id == feed_id,
                ExternalCalendarFeed.organisation_id == organisation_id,
                or_(
                    ExternalCalendarFeed.last_attempt_at.is_(None),
                    ExternalCalendarFeed.last_attempt_at < moment - REFRESH_COOLDOWN,
                ),
            )
            .values(last_attempt_at=moment)
            .returning(ExternalCalendarFeed.id, ExternalCalendarFeed.url)
            .execution_options(synchronize_session=False)
        )
    ).one_or_none()
    if claimed is None:
        # Not found (404) or read a moment ago (409). Nothing was changed.
        await get_feed(session, feed_id, organisation_id=organisation_id)
        raise BookingConflictError("This calendar was refreshed a moment ago")
    return RefreshClaim(claimed.id, claimed.url, zone_name or DEFAULT_ZONE)


async def _fetch_body(url: str, client: httpx.AsyncClient) -> bytes:
    """GET the feed through the outbound guard. Raises ``FeedFetchError``.

    The whole read, DNS resolution included, is inside ``FETCH_DEADLINE_SECONDS``.
    """
    try:
        async with asyncio.timeout(FETCH_DEADLINE_SECONDS):
            try:
                _, addresses = await ssrf.check_url(url)
            except ssrf.UnsafeTargetError:
                raise FeedFetchError(ERROR_UNSAFE_URL) from None
            try:
                fetched = await fetch_pinned(
                    client,
                    url,
                    address=addresses[0],
                    max_bytes=MAX_FEED_BYTES,
                    total_timeout=FETCH_DEADLINE_SECONDS,
                )
            except CapImportError:
                # The guard's message can name the URL's parts: never pass it on.
                raise FeedFetchError(ERROR_FETCH_FAILED) from None
            return fetched.body
    except TimeoutError:
        raise FeedFetchError(ERROR_FETCH_FAILED) from None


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


async def read_target(
    url: str, zone_name: str, client: httpx.AsyncClient, now: datetime
) -> ReadOutcome:
    """Fetch and parse one feed with no database session open.

    Never raises: an unexpected failure is recorded as ``fetch_failed`` (its type
    name is logged, never the URL or the remote text), so one feed cannot stop
    the others.
    """
    try:
        body = await _fetch_body(url, client)
        return ReadOutcome(_read_busy(body, zone_name, now), None)
    except FeedFetchError as exc:
        return ReadOutcome(None, exc.code)
    except Exception as exc:
        logger.warning(
            "External calendar read failed unexpectedly",
            extra={"error_type": type(exc).__name__},
        )
        return ReadOutcome(None, ERROR_FETCH_FAILED)


async def _store_result(
    session: AsyncSession,
    feed_id: uuid.UUID,
    *,
    outcome: ReadOutcome,
    now: datetime,
) -> None:
    """Record one attempt. Busy periods are replaced only on success, in one transaction."""
    feed = await session.get(ExternalCalendarFeed, feed_id, populate_existing=True)
    if feed is None:
        return  # deleted while it was being read
    feed.last_attempt_at = now
    if outcome.reading is None:
        feed.last_error = outcome.error
    else:
        feed.last_success_at = now
        feed.last_error = None
        feed.recurring_skipped = outcome.reading.recurring_skipped
        await session.execute(
            delete(ExternalBusyPeriod).where(ExternalBusyPeriod.feed_id == feed_id)
        )
        session.add_all(
            ExternalBusyPeriod(feed_id=feed_id, starts_at=start, ends_at=end)
            for start, end in outcome.reading.busy
        )
    await session.flush()


async def store_refresh(
    session: AsyncSession,
    claim: RefreshClaim,
    outcome: ReadOutcome,
    *,
    now: datetime,
) -> FeedView:
    """Store a claimed attempt's result and return the feed's view. The route commits."""
    await _store_result(session, claim.feed_id, outcome=outcome, now=now)
    feed = await session.get(
        ExternalCalendarFeed, claim.feed_id, populate_existing=True
    )
    if feed is None:
        raise BookingNotFoundError("External calendar")
    return to_view(feed, now)


SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


@dataclass(frozen=True)
class _Target:
    """One enabled feed to read in a run. ``url`` is kept out of ``repr``."""

    feed_id: uuid.UUID
    org_id: str
    url: str = field(repr=False)
    zone_name: str


async def _targets(session_factory: SessionFactory) -> list[_Target]:
    """Enabled feeds, least recently attempted first (fair rotation).

    A feed never attempted comes first, then the oldest attempt; ``id`` breaks ties.
    Every attempt, successful or not, moves the feed to the back, so a feed that
    keeps failing cannot hold the front of every run.
    """
    async with session_factory() as session:
        rows = await session.execute(
            select(
                ExternalCalendarFeed.id,
                ExternalCalendarFeed.organisation_id,
                ExternalCalendarFeed.url,
                BookingProfile.timezone,
            )
            .outerjoin(
                BookingProfile,
                BookingProfile.organisation_id == ExternalCalendarFeed.organisation_id,
            )
            .where(ExternalCalendarFeed.enabled.is_(True))
            .order_by(
                ExternalCalendarFeed.last_attempt_at.asc().nulls_first(),
                ExternalCalendarFeed.id.asc(),
            )
        )
        return [
            _Target(feed_id, org_id, url, timezone or DEFAULT_ZONE)
            for feed_id, org_id, url, timezone in rows.all()
        ]


async def refresh_due_feeds(
    session_factory: SessionFactory,
    *,
    http_client: httpx.AsyncClient,
    now: datetime | None = None,
) -> int:
    """Read enabled feeds (ARQ ``refresh_external_calendars``). Returns successes.

    Scheduling rules, so one tenant cannot starve the others:

    - feeds are read in ``_targets`` order;
    - no read starts after ``RUN_BUDGET_SECONDS``; the rest wait for the next run;
    - an organisation has at most one read in flight, so its slow feeds never
      occupy more than one of the ``WORKER_CONCURRENCY`` slots.

    Each read runs with no session open, then is stored in its own short
    transaction. A failure is recorded against its feed and the run goes on. Only
    counts are logged.
    """
    moment = now or utc_now()
    started = time.monotonic()
    targets = await _targets(session_factory)
    gate = asyncio.Semaphore(WORKER_CONCURRENCY)
    org_locks: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)

    async def one(target: _Target) -> bool | None:
        async with org_locks[target.org_id], gate:
            if time.monotonic() - started > RUN_BUDGET_SECONDS:
                return None  # deferred to the next run
            outcome = await read_target(
                target.url, target.zone_name, http_client, moment
            )
            try:
                async with session_factory() as session:
                    await _store_result(
                        session, target.feed_id, outcome=outcome, now=moment
                    )
                    await session.commit()
            except Exception as exc:
                logger.warning(
                    "External calendar result could not be stored",
                    extra={"error_type": type(exc).__name__},
                )
                return False
            return outcome.reading is not None

    results = await asyncio.gather(
        *(one(target) for target in targets), return_exceptions=True
    )
    succeeded = sum(1 for result in results if result is True)
    deferred = sum(1 for result in results if result is None)
    failed = len(results) - succeeded - deferred
    logger.info(
        "External calendars read: %d succeeded, %d failed, %d deferred",
        succeeded,
        failed,
        deferred,
    )
    return succeeded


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
