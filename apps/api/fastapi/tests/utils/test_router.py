"""Tests for utils router."""

from unittest.mock import patch

import asyncpg
import httpx
import pytest
from sqlalchemy.exc import OperationalError

from src.config import settings


async def test_health_check_async(async_client: httpx.AsyncClient) -> None:
    """Async test for health check (pattern for future async integration tests)."""
    response = await async_client.get(f"{settings.API_V1_STR}/utils/health-check/")
    assert response.status_code == 200
    assert response.json() is True


@patch("src.utils.router.send_email")
async def test_test_email(
    mock_send_email,
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    """Test email testing endpoint."""
    mock_send_email.return_value = None

    email_to = "test@example.com"
    response = await async_client.post(
        f"{settings.API_V1_STR}/utils/test-email/?email_to={email_to}",
        headers=superuser_token_headers_async,
    )

    assert response.status_code == 201
    content = response.json()
    assert "message" in content

    mock_send_email.assert_called_once()
    call_args = mock_send_email.call_args
    assert call_args.kwargs["email_to"] == email_to
    assert "subject" in call_args.kwargs
    assert "html_content" in call_args.kwargs


async def test_ready_ok(async_client: httpx.AsyncClient) -> None:
    response = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
    assert response.status_code == 200
    assert response.json() == {"status": "ready"}


async def test_ready_schema_behind_is_503(async_client: httpx.AsyncClient) -> None:
    """A database this release can still migrate forward is not ready (503).

    Returned, not raised, so Sentry is quiet."""
    with patch(
        "src.utils.schema_release._migration_heads", return_value=frozenset({"x"})
    ):
        response = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
    assert response.status_code == 503
    assert response.json() == {"detail": "Database schema is behind this release"}


async def test_known_revisions_include_the_heads() -> None:
    from src.utils.schema_release import _known_revisions, _migration_heads

    assert _migration_heads() <= _known_revisions()


@pytest.mark.parametrize(
    "error",
    [
        OperationalError("select 1", {}, Exception("postgresql://u:pw@db/x")),
        asyncpg.exceptions.CannotConnectNowError("starting up"),
        asyncpg.exceptions.TooManyConnectionsError("too many"),
        asyncpg.exceptions.InvalidPasswordError("bad password"),
        asyncpg.exceptions.InterfaceError("closed"),
        ConnectionRefusedError("refused"),
        TimeoutError("timed out"),
    ],
    ids=lambda e: type(e).__name__,
)
async def test_ready_expected_failures_are_503_and_not_reported(
    async_client: httpx.AsyncClient,
    error: Exception,
) -> None:
    """Expected outages answer 503, are not re-raised and never reach Sentry."""
    with (
        patch("src.utils.router.logger") as log,
        patch("src.utils.schema_release._migration_heads", side_effect=error),
        patch("sentry_sdk.capture_exception") as capture,
    ):
        response = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
    assert response.status_code == 503
    assert response.json() == {"detail": "Database unreachable"}
    capture.assert_not_called()
    # Exact template + exception class name only: no DSN or driver message text.
    log.warning.assert_called_once_with(
        "Readiness check failed: %s", type(error).__name__
    )


async def test_ready_unexpected_exception_still_propagates(
    async_client: httpx.AsyncClient,
) -> None:
    """A genuine bug must stay an exception (reported 500), not hidden as 503."""
    with (
        patch(
            "src.utils.schema_release._migration_heads", side_effect=ValueError("bug")
        ),
        pytest.raises(ValueError, match="bug"),
    ):
        await async_client.get(f"{settings.API_V1_STR}/utils/ready/")


_SECRET = "turnstile-test-secret-01"
_AUTH_SECRET = "auth-turnstile-test-secret-01"


def _production(
    monkeypatch: pytest.MonkeyPatch,
    *,
    enabled: bool = True,
    secret: str | None = _SECRET,
    auth_secret: str | None = _AUTH_SECRET,
    emergency_off: bool = False,
) -> None:
    from src import turnstile

    ts = turnstile.turnstile_settings
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(ts, "TURNSTILE_ENABLED", enabled)
    monkeypatch.setattr(ts, "TURNSTILE_SECRET_KEY", secret)
    monkeypatch.setattr(ts, "AUTH_TURNSTILE_SECRET_KEY", auth_secret)
    monkeypatch.setattr(ts, "TURNSTILE_EMERGENCY_OFF", emergency_off)


async def test_ready_production_with_bot_check_on_is_ok(
    async_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _production(monkeypatch)
    response = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
    assert response.status_code == 200


@pytest.mark.parametrize(
    ("enabled", "secret", "auth_secret", "reason"),
    [
        (False, _SECRET, _AUTH_SECRET, "production needs TURNSTILE_ENABLED=true"),
        (True, None, _AUTH_SECRET, "production needs TURNSTILE_SECRET_KEY"),
        (True, "  ", _AUTH_SECRET, "production needs TURNSTILE_SECRET_KEY"),
        (True, _SECRET, None, "production needs AUTH_TURNSTILE_SECRET_KEY"),
    ],
)
async def test_ready_production_without_bot_check_is_503(
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    enabled: bool,
    secret: str | None,
    auth_secret: str | None,
    reason: str,
) -> None:
    _production(monkeypatch, enabled=enabled, secret=secret, auth_secret=auth_secret)
    response = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
    assert response.status_code == 503
    detail = response.json()["detail"]
    assert reason in detail
    assert "test-secret-01" not in detail


async def test_ready_production_emergency_off_is_ok(
    async_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _production(
        monkeypatch, enabled=False, secret=None, auth_secret=None, emergency_off=True
    )
    response = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
    assert response.status_code == 200


@pytest.mark.parametrize("environment", ["local", "staging"])
async def test_ready_outside_production_needs_no_bot_check(
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    environment: str,
) -> None:
    _production(monkeypatch, enabled=False, secret=None, auth_secret=None)
    monkeypatch.setattr(settings, "ENVIRONMENT", environment)
    response = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
    assert response.status_code == 200


def test_emergency_off_warns_on_start(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from src import turnstile

    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_EMERGENCY_OFF", False)
    assert turnstile.warn_if_emergency_off() is False
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_EMERGENCY_OFF", True)
    with caplog.at_level("WARNING", logger="src.turnstile"):
        assert turnstile.warn_if_emergency_off() is True
    assert "TURNSTILE_EMERGENCY_OFF" in caplog.text
