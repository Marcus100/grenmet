"""Daily upload byte budget per account (#2346).

Every presigned upload reserves its declared size (the signature covers the exact
Content-Length) against the signed-in account's budget for the current UTC day. A
reservation that would pass the budget is refused and not counted, so a refused
request never uses up what is left. The check and the reservation are one
optimistic transaction (WATCH/MULTI): a refusal writes nothing. Reservations are
not returned when an upload is never sent: the budget caps what an account may ask
to store in a day.

Fail open like ``src/auth/lockout.py``: without Redis, or when it does not answer,
every reservation is allowed and the outage is alerted once
(``src.rate_limit.report_store_unavailable``).
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Protocol, cast

from redis.asyncio import Redis
from redis.exceptions import WatchError

from src.rate_limit import report_store_unavailable, store_recovered
from src.storage.config import storage_settings
from src.utils.datetime import utc_now
from src.worker.config import REQUEST_REDIS_TIMEOUT_SECONDS, worker_settings

logger = logging.getLogger(__name__)

STORE_SOURCE = "storage upload budget"
#: A day's key outlives the day, so a request at 23:59 UTC still finds its count.
KEY_TTL_SECONDS = 2 * 24 * 3600
#: Optimistic retries when other requests keep changing the same total.
RESERVE_ATTEMPTS = 8


class _Transaction(Protocol):
    """``Pipeline.multi`` as typed here: redis-py leaves it unannotated."""

    def multi(self) -> None: ...


class DailyByteBudget:
    def __init__(
        self,
        *,
        redis_url: str | None,
        daily_bytes: int,
        client: Redis | None = None,
        prefix: str = "uploadbytes",
    ) -> None:
        self._redis_url = redis_url
        self._client = client
        self._prefix = prefix
        self.daily_bytes = daily_bytes

    @property
    def enabled(self) -> bool:
        return self.daily_bytes > 0 and bool(self._redis_url or self._client)

    async def _get_client(self) -> Redis | None:
        if self._client is not None:
            return self._client
        if not self._redis_url:
            return None
        self._client = Redis.from_url(
            self._redis_url,
            decode_responses=True,
            socket_timeout=REQUEST_REDIS_TIMEOUT_SECONDS,
            socket_connect_timeout=REQUEST_REDIS_TIMEOUT_SECONDS,
        )
        return self._client

    def key(self, account: str, now: datetime) -> str:
        return f"{self._prefix}:{account}:{now.strftime('%Y%m%d')}"

    async def _check_and_reserve(
        self, client: Redis, key: str, size_bytes: int
    ) -> bool:
        """Read the day's total and add ``size_bytes`` in one optimistic step.

        WATCH makes the commit fail when another request changed the total after
        the read, and the check runs again on the new total. A refusal writes
        nothing, so there is never a count to undo. Endless contention on one
        account is not expected (starting uploads is limited per minute). After
        ``RESERVE_ATTEMPTS`` lost rounds it falls back to ``_count_then_undo``, so
        many concurrent starts cannot win through uncounted.
        """
        async with client.pipeline(transaction=True) as pipe:
            for _ in range(RESERVE_ATTEMPTS):
                try:
                    await pipe.watch(key)
                    used = int(await pipe.get(key) or 0)
                    if used + size_bytes > self.daily_bytes:
                        # Leaving the block resets the pipeline, which unwatches.
                        return False
                    cast(_Transaction, pipe).multi()
                    # The key never exists without its TTL.
                    pipe.set(key, 0, nx=True, ex=KEY_TTL_SECONDS)
                    pipe.incrby(key, size_bytes)
                    await pipe.execute()
                    return True
                except WatchError:
                    continue
        logger.warning("Upload budget stayed contended; counting unconditionally")
        return await self._count_then_undo(client, key, size_bytes)

    async def _count_then_undo(self, client: Redis, key: str, size_bytes: int) -> bool:
        """Add ``size_bytes`` unconditionally; past the budget, take it back and
        refuse. Used only when the optimistic step keeps losing."""
        async with client.pipeline(transaction=True) as pipe:
            # The key never exists without its TTL.
            pipe.set(key, 0, nx=True, ex=KEY_TTL_SECONDS)
            pipe.incrby(key, size_bytes)
            _, total = await pipe.execute()
        if int(total) <= self.daily_bytes:
            return True
        await client.decrby(key, size_bytes)
        return False

    async def reserve(
        self, account: str, size_bytes: int, *, now: datetime | None = None
    ) -> bool:
        """Count ``size_bytes`` for the account today; False (and nothing counted)
        when that would pass the daily budget."""
        if not self.enabled:
            return True
        key = self.key(account, now or utc_now())
        try:
            client = await self._get_client()
            if client is None:
                return True
            allowed = await self._check_and_reserve(client, key, size_bytes)
        except Exception:
            # Fail open: a broken store must not block uploads.
            logger.warning("Upload budget check failed; allowing upload", exc_info=True)
            report_store_unavailable(STORE_SOURCE)
            return True
        store_recovered(STORE_SOURCE)
        return allowed


upload_budget = DailyByteBudget(
    redis_url=worker_settings.REDIS_URL,
    daily_bytes=storage_settings.STORAGE_UPLOAD_DAILY_BYTES_PER_ACCOUNT,
)
