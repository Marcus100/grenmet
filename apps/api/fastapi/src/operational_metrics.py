"""Best-effort, bounded request/job counters. No visitor or employee identifiers."""

import asyncio
import hashlib
import logging
from collections.abc import Awaitable
from datetime import UTC, datetime
from typing import Any, cast
from urllib.parse import urlsplit

import httpx
from pydantic_settings import BaseSettings, SettingsConfigDict
from redis.asyncio import Redis
from redis.exceptions import RedisError


class MetricsSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TELEMETRY_", extra="ignore")
    ENABLED: bool = False
    WORKER_HEARTBEAT_URL: str = ""
    ENVIRONMENT: str = "development"
    REDIS_URL: str = "redis://localhost:6379/0"


settings = MetricsSettings()
logger = logging.getLogger(__name__)
_client: Redis | None = None
TTL = 14 * 86400


def duration_bucket(seconds: float) -> str:
    if seconds < 0.1:
        return "under-100ms"
    if seconds < 0.5:
        return "under-500ms"
    if seconds < 2:
        return "under-2s"
    return "over-2s"


async def record_request(route: str, status: int, duration: float) -> None:
    """Route must be a registered template, never request.url or a submitted value."""
    if not _enabled():
        return
    try:
        client = _shared_client()
        async with asyncio.timeout(0.05):
            key = f"telemetry:v1:{settings.ENVIRONMENT}:requests:{datetime.now(UTC):%Y-%m-%d}"
            field = (
                f"{route}|{min(max(status // 100, 1), 5)}xx|{duration_bucket(duration)}"
            )
            async with client.pipeline(transaction=True) as pipe:
                pipe.hincrby(key, field, 1)
                pipe.expire(key, TTL)
                await pipe.execute()
    except RedisError, TimeoutError, OSError:
        # Monitoring cannot fail or hold up a request when Redis is unavailable.
        return


# Both deduplication and increment are atomic, so retries cannot double count.
_COMPLETION = """
if redis.call('SET', KEYS[1], '1', 'NX', 'EX', ARGV[2]) then
 redis.call('HINCRBY', KEYS[2], ARGV[1], 1)
 redis.call('EXPIRE', KEYS[2], ARGV[2])
 return 1
end
return 0
"""
JOBS = frozenset(
    {
        "process_cap_jobs",
        "ingest_cap_feeds",
        "expire_cap_alerts",
        "send_notification_emails",
        "run_notification_sweeps",
        "purge_scan_log",
        "enqueue_booking_reminders",
        "refresh_external_calendars",
        "expire_unpaid_bookings",
        "expire_pending_bookings",
        "complete_finished_bookings",
        "sweep_booking_waitlist",
        "evaluate_paused_businesses",
        "sweep_booking_uploads",
    }
)


async def record_job(redis: Any, name: str, operation_id: str, success: bool) -> None:
    if (
        redis is None
        or not operation_id
        or not settings.ENABLED
        or name not in JOBS
        or settings.ENVIRONMENT not in {"development", "staging", "production"}
    ):
        return
    # Job execution IDs are technical, not customer IDs; store only a digest.
    digest = hashlib.sha256(f"{name}:{operation_id}".encode()).hexdigest()
    base = f"telemetry:v1:{settings.ENVIRONMENT}"
    field = f"{name}|{'completed' if success else 'failed'}"
    try:
        async with asyncio.timeout(0.05):
            await redis.eval(
                _COMPLETION,
                2,
                f"{base}:seen:{digest}:{success}",
                f"{base}:jobs:{datetime.now(UTC):%Y-%m-%d}",
                field,
                TTL,
            )
    except RedisError, TimeoutError, OSError:
        pass
    if success:
        # Its own write, so a timeout on the counter above still leaves the job's
        # last-success time fresh. The counter answers "how often"; this answers
        # "when last", which is what tells us a job has stopped.
        await _record_success(redis, _job_success_key(), name)


OUTBOXES = frozenset({"platform", "events"})
# Topics and kinds are code constants; cap the length so a bug cannot store a value.
_TOPIC_MAX = 80


def _enabled() -> bool:
    return settings.ENABLED and settings.ENVIRONMENT in {
        "development",
        "staging",
        "production",
    }


def _shared_client() -> Redis:
    global _client
    if _client is None:
        _client = Redis.from_url(
            settings.REDIS_URL, socket_connect_timeout=0.05, socket_timeout=0.05
        )
    return _client


async def record_outbox_dead(outbox: str, topic: str) -> None:
    """Count one dead-lettered message per outbox and topic (no payload or IDs)."""
    if not _enabled() or outbox not in OUTBOXES:
        return
    try:
        client = _shared_client()
        async with asyncio.timeout(0.05):
            key = f"telemetry:v1:{settings.ENVIRONMENT}:outbox:{datetime.now(UTC):%Y-%m-%d}"
            async with client.pipeline(transaction=True) as pipe:
                pipe.hincrby(key, f"{outbox}|{topic[:_TOPIC_MAX]}|dead", 1)
                pipe.expire(key, TTL)
                await pipe.execute()
    except RedisError, TimeoutError, OSError:
        return


DEAD_LETTER_MESSAGE = "Outbox message dead-lettered"


async def outbox_dead_lettered(
    outbox: str, topic: str, *, outbox_id: object, attempts: int
) -> None:
    """The one countable dead-letter signal for every outbox.

    Logs at error with a stable message (alert on it) and bumps the daily counter.
    Never pass the payload or ``last_error``: both can quote personal data."""
    logger.error(
        DEAD_LETTER_MESSAGE,
        extra={
            "outbox": outbox,
            "topic": topic[:_TOPIC_MAX],
            "outbox_id": str(outbox_id),
            "attempts": attempts,
        },
    )
    await record_outbox_dead(outbox, topic)


async def record_outbox_backlog(
    redis: Any, outbox: str, *, dead: int, stale_pending: int
) -> None:
    """Latest backlog gauges per outbox; overwritten by each health check run."""
    if redis is None or not _enabled() or outbox not in OUTBOXES:
        return
    key = f"telemetry:v1:{settings.ENVIRONMENT}:outbox-backlog"
    try:
        async with asyncio.timeout(0.05):
            await redis.hset(
                key,
                mapping={
                    f"{outbox}|dead": dead,
                    f"{outbox}|stale_pending": stale_pending,
                    f"{outbox}|checked_at": datetime.now(UTC).isoformat(),
                },
            )
            await redis.expire(key, TTL)
    except RedisError, TimeoutError, OSError:
        return


async def worker_completed(redis: Any) -> None:
    """Worker poll heartbeat after service completion; never process startup."""
    url = settings.WORKER_HEARTBEAT_URL
    if not url or redis is None:
        return
    parsed = urlsplit(url)
    if (
        parsed.scheme != "https"
        or parsed.hostname
        not in {"uptime.betterstack.com", "incidents.betterstack.com"}
        or not parsed.path.startswith("/api/v1/heartbeat/")
        or parsed.username
        or parsed.query
    ):
        return
    try:
        async with asyncio.timeout(2):
            # At most once a minute across workers in this environment.
            if not await redis.set(
                f"telemetry:v1:{settings.ENVIRONMENT}:worker-ping", "1", nx=True, ex=60
            ):
                return
            async with httpx.AsyncClient(timeout=1, follow_redirects=False) as client:
                await client.get(url)
    except RedisError, TimeoutError, OSError, httpx.HTTPError:
        return


# Last successful run of each ingest feed (UTC ISO time). The worker writes it when a
# run finishes without error; the monitoring freshness endpoint reads it. A feed that
# was never recorded has no field; no value means telemetry is off or Redis is down.
FEEDS = frozenset(
    {
        "cap_feeds",
        "opensky_flights",
        "copernicus_marine",
        "copernicus_cams",
        "model_guidance",
        "wis2box_publications",
    }
)


def _feed_key() -> str:
    return f"telemetry:v1:{settings.ENVIRONMENT}:feed-success"


def _job_success_key() -> str:
    return f"telemetry:v1:{settings.ENVIRONMENT}:job-success"


async def _record_success(redis: Any, key: str, name: str) -> None:
    """Write ``name``'s last-success time. Never raises: telemetry must not fail a job."""
    try:
        async with asyncio.timeout(0.25):
            await redis.hset(key, name, datetime.now(UTC).isoformat())
            await redis.expire(key, TTL)
    except RedisError, TimeoutError, OSError:
        return


async def _successes(key: str, known: frozenset[str]) -> dict[str, datetime] | None:
    """Last success per name, or None when telemetry is off or Redis is unreachable.

    None and an empty mapping mean different things to the caller: None is "we cannot
    tell", which must not read as "nothing has ever run".
    """
    if not _enabled():
        return None
    client = _shared_client()
    try:
        async with asyncio.timeout(0.5):
            # redis-py types hgetall as sync-or-async; this client is the asyncio one.
            raw = await cast(Awaitable[dict[Any, Any]], client.hgetall(key))
    except RedisError, TimeoutError, OSError:
        return None
    found: dict[str, datetime] = {}
    for name, value in raw.items():
        entry = name.decode() if isinstance(name, bytes) else str(name)
        text = value.decode() if isinstance(value, bytes) else str(value)
        if entry not in known:
            continue
        try:
            found[entry] = datetime.fromisoformat(text)
        except ValueError:
            continue
    return found


async def record_feed_success(redis: Any, feed: str) -> None:
    if redis is None or feed not in FEEDS or not _enabled():
        return
    await _record_success(redis, _feed_key(), feed)


async def feed_successes() -> dict[str, datetime] | None:
    """Last success per feed, or None when telemetry is off or Redis is unreachable."""
    return await _successes(_feed_key(), FEEDS)


async def job_successes() -> dict[str, datetime] | None:
    """Last success per worker job, or None when telemetry is off or Redis is down.

    Written by ``record_job`` on every success, so a job that stops running leaves a
    time that falls behind its schedule. ``src/monitoring/service.py`` turns that into
    the probe's verdict, which is how a stopped job is noticed at all (#1377).
    """
    return await _successes(_job_success_key(), JOBS)
