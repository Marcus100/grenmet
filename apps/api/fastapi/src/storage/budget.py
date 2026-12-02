"""Daily upload byte budget per account (#2346).

Every presigned upload reserves its declared size (the signature covers the exact
Content-Length) against the signed-in account's budget for the current UTC day. A
reservation that would pass the budget is refused and not counted, so a refused
request never uses up what is left. Reservations are not returned when an upload is
never sent: the budget caps what an account may ask to store in a day.

Fail open like ``src/auth/lockout.py``: without Redis, or when it does not answer,
every reservation is allowed and the outage is alerted once
(``src.rate_limit.report_store_unavailable``).
"""

from __future__ import annotations

import logging
from datetime import datetime

from redis.asyncio import Redis

from src.rate_limit import report_store_unavailable, store_recovered
from src.storage.config import storage_settings
from src.utils.datetime import utc_now
from src.worker.config import REQUEST_REDIS_TIMEOUT_SECONDS, worker_settings

logger = logging.getLogger(__name__)

STORE_SOURCE = "storage upload budget"
#: A day's key outlives the day, so a request at 23:59 UTC still finds its count.
KEY_TTL_SECONDS = 2 * 24 * 3600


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
            # One MULTI transaction: the key never exists without its TTL.
            async with client.pipeline(transaction=True) as pipe:
                pipe.set(key, 0, nx=True, ex=KEY_TTL_SECONDS)
                pipe.incrby(key, size_bytes)
                _, total = await pipe.execute()
            allowed = int(total) <= self.daily_bytes
            if not allowed:
                await client.decrby(key, size_bytes)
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
