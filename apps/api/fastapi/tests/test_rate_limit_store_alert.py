"""An unavailable rate-limit store is alerted, once per outage (issue #2342).

Every limit fails open when Redis is down, which silently removes them. The first
failure of an outage is logged at error level and sent to Sentry with only the source
name; later failures stay quiet until the store answers again.
"""

import logging
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from fakeredis import FakeAsyncRedis
from fastapi import FastAPI, Request

from src import rate_limit
from src.auth import lockout
from src.auth.config import auth_settings
from src.auth.lockout import LoginLockout, rate_limit_store_warning
from src.rate_limit import (
    STORE_UNAVAILABLE_MESSAGE,
    AsyncSafeLimiter,
    report_missing_store,
    visitor_address,
)


class BrokenRedis:
    """Every call fails as an unreachable Redis does."""

    def __getattr__(self, _name: str) -> Any:
        def fail(*_args: Any, **_kwargs: Any) -> Any:
            raise ConnectionError("Redis is down")

        return fail


@pytest.fixture(autouse=True)
def fresh_state(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(rate_limit, "_stores_down", set())


@pytest.fixture
def sentry(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []

    def capture(message: str, **kwargs: Any) -> None:
        events.append({"message": message, **kwargs})

    monkeypatch.setattr(rate_limit.sentry_sdk, "capture_message", capture)
    return events


def _errors(caplog: pytest.LogCaptureFixture) -> list[logging.LogRecord]:
    return [
        r
        for r in caplog.records
        if r.name == "src.rate_limit.store" and r.levelno == logging.ERROR
    ]


def _lockout(client: Any) -> LoginLockout:
    return LoginLockout(
        redis_url=None,
        max_attempts=5,
        lockout_seconds=900,
        window_seconds=900,
        client=client,
    )


async def test_lockout_outage_alerts_once_without_personal_data(
    sentry: list[dict[str, Any]], caplog: pytest.LogCaptureFixture
) -> None:
    broken = _lockout(BrokenRedis())
    caplog.set_level(logging.WARNING)
    assert await broken.is_locked("victim@example.com") is False
    await broken.record_failure("victim@example.com")
    assert await broken.allow("victim@example.com") is True
    await broken.reset("victim@example.com")

    assert len(sentry) == 1
    assert sentry[0]["message"] == STORE_UNAVAILABLE_MESSAGE
    assert sentry[0]["level"] == "error"
    assert sentry[0]["tags"] == {"rate_limit_source": lockout.STORE_SOURCE}
    assert "victim" not in repr(sentry)
    errors = _errors(caplog)
    assert len(errors) == 1
    assert "victim" not in errors[0].getMessage()


async def test_a_new_outage_after_recovery_alerts_again(
    sentry: list[dict[str, Any]],
) -> None:
    await _lockout(BrokenRedis()).is_locked("a@example.com")
    await _lockout(FakeAsyncRedis(decode_responses=True)).is_locked("a@example.com")
    await _lockout(BrokenRedis()).is_locked("a@example.com")
    assert len(sentry) == 2


async def test_request_limiter_fallback_alerts_once(
    sentry: list[dict[str, Any]], caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.WARNING)
    limiter = AsyncSafeLimiter(
        key_func=visitor_address,
        storage_uri="redis://127.0.0.1:1/0",
        storage_options={"socket_timeout": 0.1, "socket_connect_timeout": 0.1},
        in_memory_fallback_enabled=True,
        swallow_errors=True,
    )
    app = FastAPI()
    app.state.limiter = limiter

    @app.get("/limited")
    @limiter.limit("100/minute")
    async def limited(request: Request) -> dict[str, bool]:
        _ = request
        return {"ok": True}

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://t") as client:
        codes = [(await client.get("/limited")).status_code for _ in range(3)]
    assert codes == [200, 200, 200]
    assert [event["tags"] for event in sentry] == [
        {"rate_limit_source": AsyncSafeLimiter.STORE_SOURCE}
    ]
    assert len(_errors(caplog)) == 1


def test_missing_store_outside_local_alerts_at_startup(
    monkeypatch: pytest.MonkeyPatch,
    sentry: list[dict[str, Any]],
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(lockout.worker_settings, "REDIS_URL", None)
    monkeypatch.setattr(auth_settings, "ENVIRONMENT", "staging")
    caplog.set_level(logging.WARNING)
    warning = rate_limit_store_warning()
    assert warning is not None
    assert "password-recovery" in warning
    assert report_missing_store(warning) is True
    assert len(sentry) == 1
    assert sentry[0]["level"] == "error"
    assert len(_errors(caplog)) == 1


def test_configured_store_sends_nothing(
    sentry: list[dict[str, Any]],
) -> None:
    assert report_missing_store(None) is False
    assert sentry == []


async def test_lifespan_reports_a_missing_store(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Startup hands the store warning to the alert; shutdown work is stubbed out."""
    from src import main

    warning = "REDIS_URL is not set: test"
    reported: list[str | None] = []

    async def nothing() -> int:
        return 0

    async def closed() -> None:
        return None

    monkeypatch.setattr(main, "rate_limit_store_warning", lambda: warning)
    monkeypatch.setattr(main, "report_missing_store", reported.append)
    monkeypatch.setattr(main, "preload_schema_in_background", lambda: None)
    monkeypatch.setattr(main, "drain_background_mail", nothing)
    # The engines stay open: the rest of the test run still uses them.
    for name in (
        "wxproducts_database",
        "eregister_database",
        "wxwatch_database",
        "janitorial_database",
        "transport_database",
    ):
        monkeypatch.setattr(main, name, SimpleNamespace(close_engine=closed))
    monkeypatch.setattr(
        main,
        "main_database",
        SimpleNamespace(async_engine=SimpleNamespace(dispose=closed)),
    )

    async with main.lifespan(main.app):
        assert reported == [warning]
    assert reported == [warning]
