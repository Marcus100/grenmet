"""Scan-log exports in flight: a cap per organiser and a hard time limit (#2700).

The per-minute limit counts downloads that start. One download may last
``analytics.EXPORT_MAX_SECONDS`` and reads the event's scan log again for every
batch, so the number open at once is capped as well: ``EXPORTS_IN_FLIGHT`` per
organiser.

A place is a member of a Redis sorted set (``printix:exports:in-flight:<user id>``)
scored with the time it stops counting: the time cap plus a margin. ``ScansExport``
gives the place back when the response ends, however it ends; the score covers a
process that died first. Like the per-minute limit, the cap is off when the limiter
is off and lets the download through when Redis does not answer.
"""

import asyncio
import logging
import math
import time
import uuid
from collections.abc import AsyncIterable
from typing import Any

import anyio
from fastapi import status
from fastapi.responses import StreamingResponse
from redis.asyncio import Redis
from redis.exceptions import RedisError
from starlette.types import Send

from src.exceptions import AppException
from src.rate_limit import limiter
from src.worker.config import REQUEST_REDIS_TIMEOUT_SECONDS, worker_settings

from . import analytics

logger = logging.getLogger(__name__)

#: Downloads one organiser may have open at the same time.
EXPORTS_IN_FLIGHT = 2
#: A place outlives the time cap by this long before it stops counting on its own.
PLACE_MARGIN_SECONDS = 60
_client: Redis | None = None
_now = time.time


def _key(user_id: uuid.UUID) -> str:
    return f"printix:exports:in-flight:{user_id}"


def _redis() -> Redis | None:
    global _client
    if _client is None:
        url = worker_settings.REDIS_URL
        if not url:
            return None
        _client = Redis.from_url(
            url,
            socket_timeout=REQUEST_REDIS_TIMEOUT_SECONDS,
            socket_connect_timeout=REQUEST_REDIS_TIMEOUT_SECONDS,
        )
    return _client


async def take(user_id: uuid.UUID) -> str | None:
    """Take a place for one download, or refuse with 429 when the organiser already
    has ``EXPORTS_IN_FLIGHT`` open. ``None`` means the download is not counted (the
    limiter is off, or Redis is not configured or did not answer)."""
    if not limiter.enabled:
        return None
    client = _redis()
    if client is None:
        return None
    key = _key(user_id)
    place = uuid.uuid4().hex
    now = _now()
    keep = math.ceil(analytics.EXPORT_MAX_SECONDS + PLACE_MARGIN_SECONDS)
    try:
        async with client.pipeline(transaction=True) as pipe:
            pipe.zremrangebyscore(key, "-inf", now)
            pipe.zadd(key, {place: now + keep})
            pipe.zcard(key)
            pipe.expire(key, keep)
            _, _, open_now, _ = await pipe.execute()
    except RedisError, OSError, TimeoutError:
        logger.warning("Printix export counter unavailable; allowing the download")
        return None
    if int(open_now) > EXPORTS_IN_FLIGHT:
        await give_back(user_id, place)
        raise AppException(
            "Too many downloads at once; wait for one to finish",
            status.HTTP_429_TOO_MANY_REQUESTS,
        )
    return place


async def give_back(user_id: uuid.UUID, place: str | None) -> None:
    """Free a place. Best effort: a place that cannot be freed expires by its score."""
    client = _redis()
    if place is None or client is None:
        return
    try:
        await client.zrem(_key(user_id), place)
    except RedisError, OSError, TimeoutError:
        logger.warning("Printix export counter unavailable; the place will expire")


class ScansExport(StreamingResponse):
    """The CSV stream, ended at the time cap and followed by giving the place back.

    ``stream_scans_csv`` checks the cap before each batch, which ends the file
    cleanly for a client that is reading. It cannot act while a client has stopped
    reading, because it is then waiting to hand over a piece. This response puts the
    same cap around the whole send, so a stalled download ends too: the connection
    is closed where it stands, with no end line."""

    def __init__(
        self,
        content: AsyncIterable[str],
        *,
        user_id: uuid.UUID,
        place: str | None,
        **kwargs: Any,
    ) -> None:
        super().__init__(content, **kwargs)
        self._user_id = user_id
        self._place = place

    async def stream_response(self, send: Send) -> None:
        try:
            async with asyncio.timeout(analytics.EXPORT_MAX_SECONDS):
                await super().stream_response(send)
        except TimeoutError:
            logger.warning("printix scans export ended at the time limit mid-send")
        finally:
            # Also when the request was cancelled (the client went away).
            with anyio.CancelScope(shield=True):
                await give_back(self._user_id, self._place)
