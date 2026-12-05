"""Scan-log exports in flight: a cap per organiser and a hard time limit (#2700).

The per-minute limit counts downloads that start. One download may last
``analytics.EXPORT_MAX_SECONDS`` and reads the event's scan log again for every
batch, so the number open at once is capped as well: ``EXPORTS_IN_FLIGHT`` per
organiser.

A place is a member of a Redis sorted set (``printix:exports:in-flight:<user id>``)
scored with the time it stops counting: the time cap plus a margin. ``ScansExport``
gives the place back when the response ends, however it ends; the score covers a
process that died first. Like the per-minute limit, the cap is off when the limiter
is off. When Redis is not configured or does not answer, the places are counted in
this process instead (``_local``, same cap and same expiry), so an outage does not
lift the cap; with several API processes each then counts its own.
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
#: A failed give-back is tried once more after this pause.
GIVE_BACK_RETRY_SECONDS = 0.2
_LOCAL_PLACE = "local:"
_client: Redis | None = None
_now = time.time
#: Places counted in this process while Redis is unreachable: user -> place -> the
#: time it stops counting.
_local: dict[uuid.UUID, dict[str, float]] = {}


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


def _refuse() -> AppException:
    return AppException(
        "Too many downloads at once; wait for one to finish",
        status.HTTP_429_TOO_MANY_REQUESTS,
    )


def _take_local(user_id: uuid.UUID, now: float, keep: int) -> str:
    """Count the place in this process. No await, so it cannot interleave."""
    places = {
        place: until for place, until in _local.get(user_id, {}).items() if until > now
    }
    if len(places) >= EXPORTS_IN_FLIGHT:
        _local[user_id] = places
        raise _refuse()
    place = f"{_LOCAL_PLACE}{uuid.uuid4().hex}"
    places[place] = now + keep
    _local[user_id] = places
    return place


def _give_back_local(user_id: uuid.UUID, place: str) -> None:
    places = _local.get(user_id)
    if places is None:
        return
    places.pop(place, None)
    if not places:
        del _local[user_id]


async def take(user_id: uuid.UUID) -> str | None:
    """Take a place for one download, or refuse with 429 when the organiser already
    has ``EXPORTS_IN_FLIGHT`` open. ``None`` means the limiter is off and the
    download is not counted. Whoever takes a place gives it back (``give_back``)."""
    if not limiter.enabled:
        return None
    now = _now()
    keep = math.ceil(analytics.EXPORT_MAX_SECONDS + PLACE_MARGIN_SECONDS)
    client = _redis()
    if client is None:
        return _take_local(user_id, now, keep)
    key = _key(user_id)
    place = uuid.uuid4().hex
    try:
        async with client.pipeline(transaction=True) as pipe:
            pipe.zremrangebyscore(key, "-inf", now)
            pipe.zadd(key, {place: now + keep})
            pipe.zcard(key)
            pipe.expire(key, keep)
            _, _, open_now, _ = await pipe.execute()
    except RedisError, OSError, TimeoutError:
        logger.warning(
            "Printix export counter unavailable; counting downloads in this process"
        )
        return _take_local(user_id, now, keep)
    except BaseException:
        # Cancelled, perhaps after Redis stored the place and before its reply
        # was read: nothing else knows this place, so remove it here.
        await give_back(user_id, place)
        raise
    if int(open_now) > EXPORTS_IN_FLIGHT:
        await give_back(user_id, place)
        raise _refuse()
    return place


async def give_back(user_id: uuid.UUID, place: str | None) -> None:
    """Free a place, also when the caller is being cancelled. Best effort: a Redis
    failure is tried once more, and a place that still cannot be freed stops
    counting by its score."""
    if place is None:
        return
    if place.startswith(_LOCAL_PLACE):
        _give_back_local(user_id, place)
        return
    client = _redis()
    if client is None:
        return
    with anyio.CancelScope(shield=True):
        for last_try in (False, True):
            try:
                await client.zrem(_key(user_id), place)
            except RedisError, OSError, TimeoutError:
                if not last_try:
                    await asyncio.sleep(GIVE_BACK_RETRY_SECONDS)
                continue
            return
        logger.warning(
            "Printix export counter unavailable; a download's place will expire"
        )


class ScansExport(StreamingResponse):
    """The CSV stream, ended at the time cap and followed by giving the place back.

    ``stream_scans_csv`` checks the cap before each batch, which ends the file
    cleanly for a client that is reading. It cannot act while a client has stopped
    reading, because it is then waiting to hand over a piece. This response puts the
    same cap around the whole send, so a stalled download ends too."""

    def __init__(
        self,
        content: AsyncIterable[str],
        *,
        event_id: uuid.UUID,
        user_id: uuid.UUID,
        place: str | None,
        **kwargs: Any,
    ) -> None:
        super().__init__(content, **kwargs)
        self._event_id = event_id
        self._user_id = user_id
        self._place = place

    async def stream_response(self, send: Send) -> None:
        try:
            async with asyncio.timeout(analytics.EXPORT_MAX_SECONDS):
                await super().stream_response(send)
        except TimeoutError:
            # By design the response is left unfinished: the client is not taking
            # data, so nothing more can be sent, and the server drops the
            # connection (uvicorn logs "ASGI callable returned without completing
            # response" for it). The file has no end line, so it reads as cut short.
            logger.warning(
                "printix scans export cut at the time limit: event=%s; "
                "the connection is dropped",
                self._event_id,
            )
        finally:
            # Also when the request was cancelled (the client went away).
            await give_back(self._user_id, self._place)
