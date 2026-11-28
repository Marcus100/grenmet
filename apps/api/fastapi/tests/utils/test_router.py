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
    with patch("src.utils.router._migration_heads", return_value=frozenset({"x"})):
        response = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
    assert response.status_code == 503
    assert response.json() == {"detail": "Database schema is behind this release"}


async def test_ready_schema_ahead_stays_ready(async_client: httpx.AsyncClient) -> None:
    """An older image against a newer schema stays in rotation (deploy, rollback).

    Before 28 Nov 2026 an exact match was required, so the old container left
    rotation as soon as a deploy migrated, and a rollback never became ready."""
    from src.utils import router

    router._warned_schema_ahead = False
    router._newest_head_date.cache_clear()
    with (
        patch(
            "src.utils.router._migration_heads", return_value=frozenset({"old20261101"})
        ),
        patch(
            "src.utils.router._known_revisions", return_value=frozenset({"old20261101"})
        ),
        patch("src.utils.router.logger") as log,
    ):
        first = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
        second = await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
    router._newest_head_date.cache_clear()
    assert first.status_code == 200
    assert first.json() == {"status": "ready"}
    assert second.status_code == 200
    # Logged once per process, not on every 15-second probe.
    log.warning.assert_called_once_with("Database schema is ahead of this release")
    router._warned_schema_ahead = False


@pytest.mark.parametrize(
    ("current", "heads", "known", "ahead"),
    [
        # Fully migrated by a newer release.
        ({"new20261205"}, {"old20261101"}, {"old20261101", "base20261001"}, True),
        # Two heads: one branch newer, the other still at our head.
        (
            {"new20261205", "b20261101"},
            {"a20261101", "b20261101"},
            {"a20261101", "b20261101"},
            True,
        ),
        # Two heads: one branch newer, the other behind (known non-head).
        (
            {"new20261205", "base20261001"},
            {"a20261101", "b20261101"},
            {"a20261101", "b20261101", "base20261001"},
            False,
        ),
        # Unknown id with no date: a wrong or foreign stamp.
        ({"wrong-revision"}, {"old20261101"}, {"old20261101"}, False),
        # Unknown id dated before our newest head: not from a newer release.
        ({"other20261001"}, {"old20261101"}, {"old20261101"}, False),
        # Everything known but behind.
        ({"base20261001"}, {"old20261101"}, {"old20261101", "base20261001"}, False),
    ],
    ids=[
        "newer",
        "multi-head-newer",
        "multi-head-one-behind",
        "undated",
        "older-unknown",
        "behind",
    ],
)
def test_schema_ahead_rules(current, heads, known, ahead) -> None:
    from src.utils import router

    router._newest_head_date.cache_clear()
    with (
        patch("src.utils.router._migration_heads", return_value=frozenset(heads)),
        patch("src.utils.router._known_revisions", return_value=frozenset(known)),
    ):
        assert router._schema_ahead(frozenset(current)) is ahead
    router._newest_head_date.cache_clear()


async def test_known_revisions_include_the_heads() -> None:
    from src.utils.router import _known_revisions, _migration_heads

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
        patch("src.utils.router._migration_heads", side_effect=error),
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
        patch("src.utils.router._migration_heads", side_effect=ValueError("bug")),
        pytest.raises(ValueError, match="bug"),
    ):
        await async_client.get(f"{settings.API_V1_STR}/utils/ready/")
