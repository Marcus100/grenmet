"""Bot protection on the ticket purchase start (issue #2349).

``POST /events/listings/{slug}/orders`` has its own switch,
``EVENTS_TURNSTILE_ENABLED`` (``src.turnstile``): no check while it is off, even
when the global ``TURNSTILE_ENABLED`` of the other public forms is on; a token
verified with the platform ``TURNSTILE_SECRET_KEY`` required while it is on. A
replay of an order the member already started with the same ``Idempotency-Key``
skips the check, because a token is single-use and the replay creates nothing new.
"""

from collections.abc import Callable
from uuid import UUID

import httpx
import pytest
from sqlalchemy import func, select

from src import turnstile
from src.auth.models import User
from src.events.models import Order
from tests.events.support import BASE, SessionFactory, client_as, make_user
from tests.events.test_tickets import _event

Handler = Callable[[httpx.Request], httpx.Response]


def _enable(monkeypatch: pytest.MonkeyPatch, secret: str | None = "s3cret") -> None:
    monkeypatch.setattr(turnstile.turnstile_settings, "EVENTS_TURNSTILE_ENABLED", True)
    # The global switch of the other public forms does not matter here.
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_ENABLED", False)
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_SECRET_KEY", secret)


_NO_HOST = object()


def _cloudflare(
    monkeypatch: pytest.MonkeyPatch,
    *,
    passed: bool,
    hostname: object = "events.barrels.gd",
) -> list[httpx.Request]:
    calls: list[httpx.Request] = []
    answer: dict[str, object] = {"success": passed}
    if hostname is not _NO_HOST:
        answer["hostname"] = hostname

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(200, json=answer)

    monkeypatch.setattr(turnstile, "_transport", httpx.MockTransport(handler))
    return calls


async def _post(
    user: User,
    slug: str,
    tier: UUID,
    *,
    token: str | None = None,
    key: str | None = None,
) -> httpx.Response:
    body: dict[str, object] = {"items": [{"tier_id": str(tier), "quantity": 1}]}
    if token is not None:
        body["turnstile_token"] = token
    headers = {"Idempotency-Key": key} if key else {}
    async with client_as(user) as client:
        return await client.post(
            f"{BASE}/listings/{slug}/orders", json=body, headers=headers
        )


async def _orders(factory: SessionFactory) -> int:
    async with factory() as db:
        return int(await db.scalar(select(func.count()).select_from(Order)) or 0)


async def test_switch_off_allows_a_claim_without_a_token(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(turnstile.turnstile_settings, "EVENTS_TURNSTILE_ENABLED", False)
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_ENABLED", False)
    calls = _cloudflare(monkeypatch, passed=False)
    event = await _event(events_db, slug="ts-off")
    resp = await _post(make_user("Buyer"), event["slug"], event["tier"])
    assert resp.status_code == 201, resp.text
    assert calls == []


async def test_global_switch_alone_does_not_check_claims(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Staging and production run with TURNSTILE_ENABLED on for the contact and
    # newsletter forms; the Events site may have no widget yet, so its claims
    # stay unchecked until EVENTS_TURNSTILE_ENABLED is set.
    monkeypatch.setattr(turnstile.turnstile_settings, "EVENTS_TURNSTILE_ENABLED", False)
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_ENABLED", True)
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_SECRET_KEY", "s3cret")
    calls = _cloudflare(monkeypatch, passed=False)
    event = await _event(events_db, slug="ts-global-only")
    resp = await _post(make_user("Buyer"), event["slug"], event["tier"])
    assert resp.status_code == 201, resp.text
    assert calls == []
    assert await _orders(events_db) == 1


def test_events_switch_defaults_to_off() -> None:
    assert (
        turnstile.TurnstileSettings.model_fields["EVENTS_TURNSTILE_ENABLED"].default
        is False
    )


async def test_switch_on_refuses_a_claim_without_a_token(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    _enable(monkeypatch)
    calls = _cloudflare(monkeypatch, passed=True)
    event = await _event(events_db, slug="ts-missing")
    resp = await _post(make_user("Buyer"), event["slug"], event["tier"])
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Verification failed"
    assert calls == []  # a missing token never reaches Cloudflare
    assert await _orders(events_db) == 0


async def test_switch_on_refuses_a_rejected_token(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    _enable(monkeypatch)
    calls = _cloudflare(monkeypatch, passed=False)
    event = await _event(events_db, slug="ts-rejected")
    resp = await _post(
        make_user("Buyer"), event["slug"], event["tier"], token="bad-token"
    )
    assert resp.status_code == 400
    assert len(calls) == 1
    assert await _orders(events_db) == 0


async def test_switch_on_accepts_a_verified_token(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    _enable(monkeypatch)
    calls = _cloudflare(monkeypatch, passed=True)
    event = await _event(events_db, slug="ts-passed")
    resp = await _post(
        make_user("Buyer"), event["slug"], event["tier"], token="good-token"
    )
    assert resp.status_code == 201, resp.text
    assert len(calls) == 1
    assert b"response=good-token" in calls[0].content
    assert await _orders(events_db) == 1


async def test_switch_on_without_a_secret_fails_closed(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    _enable(monkeypatch, secret=None)
    event = await _event(events_db, slug="ts-nosecret")
    resp = await _post(
        make_user("Buyer"), event["slug"], event["tier"], token="any-token"
    )
    assert resp.status_code == 503
    assert await _orders(events_db) == 0


async def test_a_replayed_key_skips_the_check_and_returns_the_same_order(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    _enable(monkeypatch)
    calls = _cloudflare(monkeypatch, passed=True)
    event = await _event(events_db, slug="ts-replay")
    user = make_user("Buyer")
    first = await _post(
        user, event["slug"], event["tier"], token="good-token", key="ts-replay-key-1"
    )
    assert first.status_code == 201, first.text
    # The token was spent; the retry after a lost response sends none.
    again = await _post(user, event["slug"], event["tier"], key="ts-replay-key-1")
    assert again.status_code == 201, again.text
    assert again.json()["id"] == first.json()["id"]
    assert len(calls) == 1
    assert await _orders(events_db) == 1


async def test_a_new_key_still_needs_a_token(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    _enable(monkeypatch)
    _cloudflare(monkeypatch, passed=True)
    event = await _event(events_db, slug="ts-newkey")
    resp = await _post(
        make_user("Buyer"), event["slug"], event["tier"], key="ts-fresh-key-1"
    )
    assert resp.status_code == 400
    assert await _orders(events_db) == 0


@pytest.mark.parametrize(
    ("host", "slug"),
    [
        ("events.barrels.gd", "ts-host-prod"),
        ("EVENTS.staging.barrels.gd", "ts-host-stg"),
    ],
)
async def test_a_token_solved_on_an_events_host_is_accepted(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch, host: str, slug: str
) -> None:
    _enable(monkeypatch)
    _cloudflare(monkeypatch, passed=True, hostname=host)
    event = await _event(events_db, slug=slug)
    resp = await _post(make_user("Buyer"), event["slug"], event["tier"], token="t")
    assert resp.status_code == 201, resp.text


async def test_a_token_solved_on_another_site_is_refused(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Same platform site key, solved on another site's form: not an Events token.
    _enable(monkeypatch)
    _cloudflare(monkeypatch, passed=True, hostname="barrels.gd")
    event = await _event(events_db, slug="ts-otherhost")
    resp = await _post(make_user("Buyer"), event["slug"], event["tier"], token="t")
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Verification failed"
    assert await _orders(events_db) == 0


async def test_an_answer_without_a_hostname_is_refused(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    _enable(monkeypatch)
    _cloudflare(monkeypatch, passed=True, hostname=_NO_HOST)
    event = await _event(events_db, slug="ts-nohost")
    resp = await _post(make_user("Buyer"), event["slug"], event["tier"], token="t")
    assert resp.status_code == 400
    assert await _orders(events_db) == 0


async def test_the_hostname_allowlist_is_configurable(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    _enable(monkeypatch)
    monkeypatch.setattr(
        turnstile.turnstile_settings,
        "EVENTS_TURNSTILE_HOSTNAMES",
        " tickets.example.test , ",
    )
    _cloudflare(monkeypatch, passed=True, hostname="events.barrels.gd")
    event = await _event(events_db, slug="ts-config")
    resp = await _post(make_user("Buyer"), event["slug"], event["tier"], token="t")
    assert resp.status_code == 400
    assert await _orders(events_db) == 0


def test_other_forms_keep_no_hostname_check() -> None:
    # The global and per-site policies are unchanged: no hostname check.
    assert turnstile.FixedPolicy("enforce", "s3cret").hostnames is None


async def test_an_empty_hostname_allowlist_fails_closed(
    events_db: SessionFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    _enable(monkeypatch)
    monkeypatch.setattr(
        turnstile.turnstile_settings, "EVENTS_TURNSTILE_HOSTNAMES", " , "
    )
    _cloudflare(monkeypatch, passed=True, hostname="events.barrels.gd")
    event = await _event(events_db, slug="ts-emptylist")
    resp = await _post(make_user("Buyer"), event["slug"], event["tier"], token="t")
    assert resp.status_code == 400
    assert await _orders(events_db) == 0
