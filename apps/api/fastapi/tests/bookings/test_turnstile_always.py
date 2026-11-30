"""Turnstile is always required on public booking creation (owner decision, 29 Nov 2026).

A site's ``turnstile_mode`` cannot switch it off. ``TURNSTILE_ENABLED=false`` is the
emergency switch. When Cloudflare cannot be reached, a booking is accepted only with
a valid emailed-code proof (single use); a rejected token is never rescued by a proof.
"""

import uuid
from collections.abc import Callable

import httpx
import pytest
from cryptography.fernet import Fernet
from sqlalchemy.ext.asyncio import AsyncSession

from src import turnstile
from src.organisations import sites
from src.organisations.config import organisations_settings
from src.organisations.models import PublicSite, new_public_site_id
from tests.bookings.email_code_helpers import booking_count, get_proof, known_studio
from tests.bookings.test_public_bookings import API, _body, _book, _slots, _studio
from tests.factories import make_user
from tests.organisations.support import headers_for

EMAIL = "newcomer@example.com"


def _enable(monkeypatch: pytest.MonkeyPatch, secret: str | None = "s3cret") -> None:
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_ENABLED", True)
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_SECRET_KEY", secret)


type Handler = Callable[[httpx.Request], httpx.Response]


def _use(monkeypatch: pytest.MonkeyPatch, handler: Handler) -> None:
    monkeypatch.setattr(turnstile, "_transport", httpx.MockTransport(handler))


def _verdict(passed: bool) -> Handler:
    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"success": passed})

    return handler


def _down(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("Cloudflare unreachable", request=request)


async def test_emergency_switch_off_skips_the_check(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client)
    slot = (await _slots(async_client, studio))[0]
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_ENABLED", False)
    _use(monkeypatch, _down)  # never asked
    assert (await _book(async_client, studio, slot)).status_code == 201


async def test_enabled_without_a_secret_fails_closed(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client)
    slot = (await _slots(async_client, studio))[0]
    _enable(monkeypatch, secret=None)
    response = await _book(async_client, studio, slot, turnstile_token="tok")
    assert response.status_code == 503
    assert await booking_count(db_async, studio.org_id) == 0


async def test_cloudflare_unreachable_refuses_a_booking_without_a_proof(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client)
    slot = (await _slots(async_client, studio))[0]
    _enable(monkeypatch)
    _use(monkeypatch, _down)
    refused = await _book(async_client, studio, slot, turnstile_token="tok")
    assert refused.status_code == 503
    assert "try again" in refused.json()["detail"].lower()
    assert await booking_count(db_async, studio.org_id) == 0


async def test_cloudflare_server_error_counts_as_unreachable(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client)
    slot = (await _slots(async_client, studio))[0]
    _enable(monkeypatch)
    _use(monkeypatch, lambda _: httpx.Response(500))
    refused = await _book(async_client, studio, slot, turnstile_token="tok")
    assert refused.status_code == 503


async def test_cloudflare_unreachable_accepts_a_booking_with_a_verified_code(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # EMAIL is already a contact, so a free booking needs (and gets) a code.
    # The code is fetched while the check is off: the code request needs Turnstile
    # too, so it cannot be fetched during the outage.
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_ENABLED", False)
    studio, slots = await known_studio(db_async, async_client, EMAIL)
    slot = slots[-1]
    proof = await get_proof(db_async, async_client, studio, slot, EMAIL)
    bookings_before = await booking_count(db_async, studio.org_id)

    _enable(monkeypatch)
    _use(monkeypatch, _down)
    created = await _book(
        async_client,
        studio,
        slot,
        customer_email=EMAIL,
        email_proof=proof,
        turnstile_token="tok",
    )
    assert created.status_code == 201, created.text
    assert await booking_count(db_async, studio.org_id) == bookings_before + 1

    # The proof is single use: the same proof does not book the slot again.
    again = await _book(
        async_client,
        studio,
        slot,
        customer_email=EMAIL,
        email_proof=proof,
        turnstile_token="tok",
    )
    assert again.status_code == 403
    assert await booking_count(db_async, studio.org_id) == bookings_before + 1


async def test_cloudflare_unreachable_asks_for_the_proof_even_for_a_free_new_address(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client)
    slot = (await _slots(async_client, studio))[0]
    _enable(monkeypatch)
    _use(monkeypatch, _down)
    # A proof-less free booking from a new address would normally need no code; in
    # the outage it still needs one, so the request is refused, not stored.
    response = await _book(
        async_client, studio, slot, customer_email=EMAIL, turnstile_token="tok"
    )
    assert response.status_code == 503
    assert await booking_count(db_async, studio.org_id) == 0


async def test_a_rejected_token_is_not_rescued_by_a_proof(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_ENABLED", False)
    studio, slots = await known_studio(db_async, async_client, EMAIL)
    slot = slots[-1]
    proof = await get_proof(db_async, async_client, studio, slot, EMAIL)
    _enable(monkeypatch)
    _use(monkeypatch, _verdict(False))
    response = await _book(
        async_client,
        studio,
        slot,
        customer_email=EMAIL,
        email_proof=proof,
        turnstile_token="bad",
    )
    assert response.status_code == 400
    assert await booking_count(db_async, studio.org_id) == 1  # the known_studio one


async def test_cloudflare_unreachable_refuses_the_code_request_with_a_retry(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client)
    slot = (await _slots(async_client, studio))[0]
    _enable(monkeypatch)
    _use(monkeypatch, _down)
    response = await async_client.post(
        f"{API}/public/{studio.slug}/email-code",
        json={
            "service_id": studio.service_id,
            "starts_at": slot,
            "customer_email": EMAIL,
            "turnstile_token": "tok",
        },
    )
    assert response.status_code == 503
    assert "try again" in response.json()["detail"].lower()


async def test_a_site_policy_cannot_skip_the_check_for_the_code_request(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client)
    slot = (await _slots(async_client, studio))[0]
    _enable(monkeypatch)
    _use(monkeypatch, _verdict(False))
    response = await async_client.post(
        f"{API}/public/{studio.slug}/email-code",
        json={
            "service_id": studio.service_id,
            "starts_at": slot,
            "customer_email": f"x-{uuid.uuid4().hex[:6]}@example.com",
        },
    )
    assert response.status_code == 400


async def test_a_site_that_enforces_keeps_its_check_while_the_global_switch_is_off(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The stronger setting wins: a site's own enforcement is not dropped (29 Nov review)."""
    monkeypatch.setattr(
        organisations_settings,
        "ORG_SECRET_ENCRYPTION_KEYS",
        [Fernet.generate_key().decode()],
    )
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    db_async.add(
        PublicSite(
            id=new_public_site_id(),
            organisation_id=studio.org_id,
            key=studio.slug,
            name="Salon site",
            accepts_contact=False,
            accepts_subscriptions=False,
            turnstile_mode="enforce",
            turnstile_secret_encrypted=sites._encrypt("site-s"),
        )
    )
    await db_async.commit()
    monkeypatch.setattr(turnstile.turnstile_settings, "TURNSTILE_ENABLED", False)
    _use(monkeypatch, _down)  # never asked without a token
    assert (await _book(async_client, studio, slots[0])).status_code == 400

    # With a token, the site's own secret is the one Cloudflare is asked with.
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.content.decode())
        return httpx.Response(200, json={"success": True})

    _use(monkeypatch, handler)
    created = await _book(async_client, studio, slots[1], turnstile_token="ok")
    assert created.status_code == 201, created.text
    assert "secret=site-s" in seen[0]


async def test_an_outage_does_not_accept_a_junk_proof_from_a_verified_payer(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A verified signed-in payer is exempt normally, but not while Cloudflare is down."""
    user = await make_user(db_async, verified=True)
    studio = await _studio(db_async, async_client)
    slot = (await _slots(async_client, studio))[0]
    _enable(monkeypatch)
    _use(monkeypatch, _down)
    url = f"{API}/public/{studio.slug}/bookings"

    async def post(proof: str | None) -> httpx.Response:
        return await async_client.post(
            url,
            headers={"Idempotency-Key": uuid.uuid4().hex, **headers_for(user)},
            json=_body(
                studio,
                slot,
                customer_email=user.email,
                email_proof=proof,
                turnstile_token="tok",
            ),
        )

    junk = await post("x")
    assert junk.status_code == 403, junk.text
    none = await post(None)
    assert none.status_code == 503, none.text
    assert await booking_count(db_async, studio.org_id) == 0
