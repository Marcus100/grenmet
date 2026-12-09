"""Shared Redis settings (kernel).

Rate limits, lockout, emailed codes, caches and the background worker share one
Redis instance. When REDIS_URL is unset the app falls back to in-memory rate
limiting and the worker uses a localhost default; set it in staging and
production for the shared instance. Moved here from ``src/worker/config.py``
(#2873) so the kernel's rate limiter reads it without importing a module.
"""

from pydantic_settings import BaseSettings, SettingsConfigDict


class RedisConfig(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env.local",
        env_ignore_empty=True,
        extra="ignore",
    )

    # When None: rate limiting stays in-memory; worker defaults to localhost.
    REDIS_URL: str | None = None

    @property
    def redis_dsn(self) -> str:
        return self.REDIS_URL or "redis://localhost:6379/0"


redis_config = RedisConfig()

# Request-path Redis clients (lockout, email codes, CAP and flight caches) must fail
# fast when Redis stops answering, not hang the request. Each call site already
# treats a Redis error as its fail-open or fail-closed path, so a timeout takes that
# same path. Half a second is far above a healthy round trip on the shared instance.
REQUEST_REDIS_TIMEOUT_SECONDS = 0.5
