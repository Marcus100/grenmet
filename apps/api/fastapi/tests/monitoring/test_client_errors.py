"""Phone-app error intake: a rate-limited, codes-only public write (issue #1703).

No cookie, no echo of the input, and nothing reaches Sentry except the five tags
the app sends (app, area, error_class, digest, release).
"""

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import timedelta
from typing import Any

import httpx
import pytest

from src.monitoring import service
from src.rate_limit import limiter
from src.telemetry import scrub_sentry_event
from src.utils.datetime import utc_now

ENDPOINT = "/api/v1/monitoring/public/client-errors"
DIGEST = "9f2c4a7b1e0d"


def _report(**overrides: Any) -> dict[str, Any]:
    now = utc_now()
    body: dict[str, Any] = {
        "app": "printix",
        "area": "offline-sync",
        "error_class": "TypeError",
        "digest": DIGEST,
        "occurred_at": (now - timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "release": "1.15.0",
        "count": 3,
    }
    body.update(overrides)
    return body


class _FakeScope:
    def __init__(self) -> None:
        self.tags: dict[str, str] = {}
        self.fingerprint: list[str] | None = None

    def set_tag(self, key: str, value: str) -> None:
        self.tags[key] = value


@pytest.fixture
def sentry(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, str], Any]]:
    """Sentry switched on; each captured message is (text, tags, fingerprint)."""
    scopes: list[_FakeScope] = []
    captured: list[tuple[str, dict[str, str], Any]] = []

    @contextmanager
    def new_scope() -> Iterator[_FakeScope]:
        scope = _FakeScope()
        scopes.append(scope)
        yield scope
        scopes.pop()

    def capture_message(message: str, **_options: object) -> None:
        scope = scopes[-1]
        captured.append((message, dict(scope.tags), scope.fingerprint))

    monkeypatch.setattr(service.sentry_sdk, "is_initialized", lambda: True)
    monkeypatch.setattr(service.sentry_sdk, "new_scope", new_scope)
    monkeypatch.setattr(service.sentry_sdk, "capture_message", capture_message)
    return captured


@pytest.fixture
def limits_on(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(limiter, "enabled", True)
    limiter.reset()
    yield
    limiter.reset()
    monkeypatch.setattr(limiter, "enabled", False)


@pytest.mark.asyncio
async def test_accepts_a_codes_only_report_with_204_and_no_cookie(
    async_client: httpx.AsyncClient, sentry: list[Any]
) -> None:
    response = await async_client.post(ENDPOINT, json=_report())

    assert response.status_code == 204
    assert response.content == b""
    assert "set-cookie" not in response.headers
    assert len(sentry) == 1


@pytest.mark.asyncio
async def test_sentry_gets_only_the_five_allowed_tags(
    async_client: httpx.AsyncClient, sentry: list[Any]
) -> None:
    await async_client.post(ENDPOINT, json=_report())

    _message, tags, fingerprint = sentry[0]
    assert tags == {
        "app": "printix",
        "area": "offline-sync",
        "error_class": "TypeError",
        "digest": DIGEST,
        "release": "1.15.0",
    }
    assert fingerprint == [
        "client-error",
        "printix",
        "offline-sync",
        "TypeError",
        DIGEST,
    ]


@pytest.mark.asyncio
async def test_sentry_event_survives_the_privacy_scrubber_with_its_tags(
    async_client: httpx.AsyncClient, sentry: list[Any]
) -> None:
    await async_client.post(ENDPOINT, json=_report(release=None, digest=None))
    _message, tags, _fingerprint = sentry[0]

    event = scrub_sentry_event({"tags": dict(tags), "extra": {"x": "y"}}, {})

    assert event is not None
    assert event["tags"] == {
        "app": "printix",
        "area": "offline-sync",
        "error_class": "TypeError",
    }
    assert "extra" not in event


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "extra_field",
    ["message", "stack", "url", "user_id", "scanned_value", "email", "secret"],
)
async def test_rejects_any_field_outside_the_schema(
    async_client: httpx.AsyncClient, sentry: list[Any], extra_field: str
) -> None:
    response = await async_client.post(
        ENDPOINT, json=_report(**{extra_field: "private text"})
    )

    assert response.status_code == 422
    assert sentry == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "override",
    [
        {"app": "gms"},
        {"area": "Scan Value 4711"},
        {"area": "a" * 41},
        {"error_class": "Error: 12345678901"},
        {"error_class": ""},
        {"digest": "NOT-HEX"},
        {"digest": "abc"},
        {"release": "x" * 33},
        {"count": 0},
        {"count": 51},
        {"occurred_at": None},
    ],
)
async def test_rejects_values_outside_their_rules(
    async_client: httpx.AsyncClient, sentry: list[Any], override: dict[str, Any]
) -> None:
    response = await async_client.post(ENDPOINT, json=_report(**override))

    assert response.status_code == 422
    assert sentry == []


@pytest.mark.asyncio
@pytest.mark.usefixtures("sentry")
async def test_accepts_the_edges_of_the_count_range(
    async_client: httpx.AsyncClient,
) -> None:
    assert (await async_client.post(ENDPOINT, json=_report(count=1))).status_code == 204
    assert (
        await async_client.post(ENDPOINT, json=_report(count=50))
    ).status_code == 204


@pytest.mark.asyncio
async def test_rejects_a_timestamp_older_than_a_day(
    async_client: httpx.AsyncClient, sentry: list[Any]
) -> None:
    old = (utc_now() - timedelta(hours=25)).strftime("%Y-%m-%dT%H:%M:%S.000Z")

    response = await async_client.post(ENDPOINT, json=_report(occurred_at=old))

    assert response.status_code == 422
    assert sentry == []


@pytest.mark.asyncio
async def test_rejects_a_timestamp_in_the_future(
    async_client: httpx.AsyncClient, sentry: list[Any]
) -> None:
    ahead = (utc_now() + timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%S.000Z")

    response = await async_client.post(ENDPOINT, json=_report(occurred_at=ahead))

    assert response.status_code == 422
    assert sentry == []


@pytest.mark.asyncio
async def test_refuses_a_body_over_the_size_cap_before_parsing(
    async_client: httpx.AsyncClient, sentry: list[Any]
) -> None:
    padded = '{"app":"printix","pad":"' + "x" * 3000 + '"}'

    response = await async_client.post(
        ENDPOINT, content=padded, headers={"content-type": "application/json"}
    )

    assert response.status_code == 413
    assert sentry == []


@pytest.mark.asyncio
async def test_refuses_text_that_is_not_a_report(
    async_client: httpx.AsyncClient, sentry: list[Any]
) -> None:
    response = await async_client.post(
        ENDPOINT, content=b"not json", headers={"content-type": "text/plain"}
    )

    assert response.status_code == 422
    assert sentry == []


@pytest.mark.asyncio
@pytest.mark.usefixtures("sentry")
async def test_error_answers_never_echo_the_input(
    async_client: httpx.AsyncClient,
) -> None:
    marker = "SCANNED-VALUE-4711-MARKER"

    response = await async_client.post(ENDPOINT, json=_report(app=marker))

    assert response.status_code == 422
    assert marker not in response.text


@pytest.mark.asyncio
async def test_without_sentry_the_report_is_accepted_and_logs_no_input(
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(service.sentry_sdk, "is_initialized", lambda: False)
    caplog.set_level(logging.DEBUG)

    response = await async_client.post(ENDPOINT, json=_report(area="offline-live"))

    assert response.status_code == 204
    assert "offline-live" not in caplog.text
    assert "TypeError" not in caplog.text


@pytest.mark.asyncio
@pytest.mark.usefixtures("sentry", "limits_on")
async def test_rate_limit_answers_429_after_thirty_a_minute(
    async_client: httpx.AsyncClient,
) -> None:
    statuses = [
        (await async_client.post(ENDPOINT, json=_report())).status_code
        for _ in range(31)
    ]

    assert statuses[:30] == [204] * 30
    assert statuses[30] == 429
