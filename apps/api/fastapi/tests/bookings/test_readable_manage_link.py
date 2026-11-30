"""Readable manage links, ``<REFERENCE>-<secret>`` (issue #1952).

A new booking's manage link reads ``BBB-1001-<22 characters>``. The reference names
the booking and grants nothing; the secret's hash is compared in constant time, and
only for the booking the reference names. Every refusal is the answer an unknown
token already gets. Older links (the legacy token and signed links) keep working.
"""

import hashlib
import re
import secrets
import uuid

import httpx
import pytest
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings import manage_link, manage_secret, public, references
from src.bookings.models import Booking
from tests.bookings.test_manage_links import (
    MANAGE_PREFIX,
    _mail_html,
    _manage_token,
    _open,
)
from tests.bookings.test_public_bookings import (
    API,
    MANAGE,
    _book,
    _booked,
    _booking_for,
    _slots,
    _studio,
)
from tests.bookings.test_studio_create import _create

SECRET = re.compile(r"^[A-Za-z0-9_-]{22}$")


def _split(token: str, reference: str) -> str:
    """The secret of a readable token, checking its shape on the way."""
    assert token.startswith(f"{reference}-"), token
    secret = token.removeprefix(f"{reference}-")
    assert SECRET.match(secret), secret
    return secret


def _other_secret(secret: str) -> str:
    """A different secret of the same shape."""
    return secret[:-1] + ("A" if secret[-1] != "A" else "B")


# --- pure ------------------------------------------------------------------------------


def test_the_secret_is_128_bits_and_only_its_hash_is_kept() -> None:
    secret, stored = manage_secret.new_secret()
    assert SECRET.match(secret)
    assert manage_secret.SECRET_BYTES * 8 >= 128
    assert stored == hashlib.sha256(secret.encode()).hexdigest()
    assert manage_secret.matches(stored, secret)
    assert not manage_secret.matches(stored, _other_secret(secret))
    assert not manage_secret.matches(None, secret)


@pytest.mark.parametrize(
    ("token", "parsed"),
    [
        ("BBB-1001-abcdefghijklmnopqrstuv", ("BBB-1001", "abcdefghijklmnopqrstuv")),
        # A secret may itself hold dashes: it is always the last 22 characters.
        ("SAL-12345--bcd-fghijklmnop_rstuv", ("SAL-12345", "-bcd-fghijklmnop_rstuv")),
        ("BBB-1001", None),  # a reference alone
        ("BBB-1001-", None),
        ("BBB-1001-abcdefghijklmnopqrstu", None),  # 21 characters
        ("BBB-1001-abcdefghijklmnopqrstuvw", None),  # 23 characters
        ("bbb-1001-abcdefghijklmnopqrstuv", None),  # references are upper case
        ("BBB-1001-abcdefghijklmnopqrstu=", None),
        ("v1.abc.123.tag", None),
        ("a" * 43, None),
    ],
)
def test_parse_reads_only_the_readable_shape(
    token: str, parsed: tuple[str, str] | None
) -> None:
    assert manage_secret.parse(token) == parsed


def test_a_booking_without_a_reference_keeps_the_legacy_token() -> None:
    issued = public.issue_manage_token(None)
    assert manage_secret.parse(issued.token) is None
    assert issued.token_hash == public.hash_token(issued.token)
    assert issued.secret_hash is None


@pytest.mark.parametrize("reference", ["bad ref", "TOOLONGPREFIX-1", "sal-1001"])
def test_a_reference_the_shape_does_not_fit_keeps_the_legacy_token(
    reference: str,
) -> None:
    issued = public.issue_manage_token(reference)
    assert len(issued.token) == 43
    assert manage_secret.parse(issued.token) is None
    assert issued.token_hash == public.hash_token(issued.token)
    assert issued.secret_hash is None


async def test_a_booking_whose_reference_does_not_fit_opens_by_legacy_token(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A future prefix shape or an imported reference never gets a link that 404s."""

    async def odd_reference(*_args: object) -> str:
        return f"TOOLONGPREFIX-{secrets.randbelow(10**6)}"

    monkeypatch.setattr(references, "next_reference", odd_reference)
    _, receipt, _ = await _booked(db_async, async_client)
    token = receipt["manage_token"]
    assert receipt["booking"]["reference"].startswith("TOOLONGPREFIX-")
    assert len(token) == 43
    assert manage_secret.parse(token) is None
    booking = await _booking_for(db_async, receipt["booking"]["id"])
    assert booking.manage_secret_hash is None
    assert booking.manage_token_hash == public.hash_token(token)
    opened = await _open(async_client, token)
    assert opened.status_code == 200, opened.text
    assert opened.json()["id"] == receipt["booking"]["id"]


def test_a_booking_with_a_reference_gets_the_readable_token() -> None:
    issued = public.issue_manage_token("BBB-1001")
    secret = _split(issued.token, "BBB-1001")
    assert issued.secret_hash == manage_secret.hash_secret(secret)
    # The legacy hash is stored for a token nobody is given.
    assert issued.token_hash != public.hash_token(issued.token)


# --- opening ---------------------------------------------------------------------------


async def test_the_readable_link_opens_the_booking(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    _, receipt, _ = await _booked(db_async, async_client)
    reference = receipt["booking"]["reference"]
    token = receipt["manage_token"]
    _split(token, reference)
    assert receipt["manage_url"] == MANAGE.replace("{token}", token)

    opened = await _open(async_client, token)
    assert opened.status_code == 200, opened.text
    assert opened.json()["id"] == receipt["booking"]["id"]
    assert opened.json()["reference"] == reference
    ics = await async_client.get(f"{API}/public/bookings/{token}/ics")
    assert ics.status_code == 200


async def test_the_creation_mail_carries_the_readable_link(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio, receipt, _ = await _booked(db_async, async_client)
    booking_id = receipt["booking"]["id"]
    html = await _mail_html(
        db_async, studio.org_id, f"booking-confirmation:{booking_id}"
    )
    token = _manage_token(html)
    assert token == receipt["manage_token"]
    _split(token, receipt["booking"]["reference"])
    assert f"{MANAGE_PREFIX}{token}" in html


async def test_the_staff_entered_confirmation_carries_the_readable_link(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slot = (await _slots(async_client, studio))[0]
    created = await _create(
        async_client,
        studio,
        slot,
        customer_email="walk-in@example.com",
        send_confirmation=True,
    )
    assert created.status_code == 201, created.text
    body = created.json()
    html = await _mail_html(
        db_async, studio.org_id, f"booking-confirmation:{body['id']}"
    )
    token = _manage_token(html)
    _split(token, body["reference"])
    opened = await _open(async_client, token)
    assert opened.status_code == 200, opened.text
    assert opened.json()["id"] == body["id"]


async def test_a_wrong_secret_or_reference_is_refused_like_an_unknown_token(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio, first, slots = await _booked(db_async, async_client)
    second = (await _book(async_client, studio, slots[-1])).json()
    one_ref, two_ref = first["booking"]["reference"], second["booking"]["reference"]
    one_secret = _split(first["manage_token"], one_ref)
    two_secret = _split(second["manage_token"], two_ref)

    unknown = await _open(async_client, "a" * 43)
    assert unknown.status_code == 404
    refused = {
        "a wrong secret": f"{one_ref}-{_other_secret(one_secret)}",
        "another booking's reference": f"{two_ref}-{one_secret}",
        "another booking's secret": f"{one_ref}-{two_secret}",
        "an unknown reference": f"ZZZ-99999-{one_secret}",
        "a secret one short": f"{one_ref}-{one_secret[:-1]}",
        "the reference and a dash": f"{one_ref}-" + "-" * 22,
    }
    for label, token in refused.items():
        for path in ("", "/ics"):
            response = await async_client.get(f"{API}/public/bookings/{token}{path}")
            assert response.status_code == 404, (label, path)
            assert response.json() == unknown.json(), (label, path)
        cancel = await async_client.post(f"{API}/public/bookings/{token}/cancel")
        assert cancel.status_code == 404, label
        assert cancel.json() == unknown.json(), label
    # Nothing was cancelled by any of them.
    assert (await _open(async_client, first["manage_token"])).json()[
        "status"
    ] == "confirmed"


async def test_a_reference_alone_opens_nothing(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    _, receipt, _ = await _booked(db_async, async_client)
    reference = receipt["booking"]["reference"]
    # A reference is shorter than any token: the route refuses it exactly as it
    # refuses any other token of that length, before looking anything up.
    alone = await _open(async_client, reference)
    same_length = await _open(async_client, "x" * len(reference))
    assert alone.status_code == same_length.status_code == 422
    assert alone.json() == same_length.json()
    # Padded to a token's length it is still only an unknown token.
    unknown = await _open(async_client, "a" * 43)
    padded = await _open(async_client, f"{reference}-" + "0" * 22)
    assert padded.status_code == 404
    assert padded.json() == unknown.json()


async def test_the_secret_is_compared_in_constant_time(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, receipt, _ = await _booked(db_async, async_client)
    token = receipt["manage_token"]
    reference = receipt["booking"]["reference"]
    secret = _split(token, reference)
    wrong = _other_secret(secret)
    calls: list[tuple[bytes, bytes]] = []
    real = manage_secret.compare_digest

    def spy(a: bytes, b: bytes) -> bool:
        calls.append((a, b))
        return real(a, b)

    monkeypatch.setattr(manage_secret, "compare_digest", spy)
    stored = manage_secret.hash_secret(secret).encode()
    assert (await _open(async_client, token)).status_code == 200
    assert (stored, stored) in calls
    calls.clear()
    assert (await _open(async_client, f"{reference}-{wrong}")).status_code == 404
    # The wrong secret was compared with this booking's stored hash, not skipped.
    assert (stored, manage_secret.hash_secret(wrong).encode()) in calls


async def test_a_reference_two_businesses_share_opens_each_own_booking(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    _, one, _ = await _booked(db_async, async_client)
    _, two, _ = await _booked(db_async, async_client)
    # References are unique per business only: make the second business's match.
    shared = one["booking"]["reference"]
    await db_async.execute(
        update(Booking)
        .where(Booking.id == uuid.UUID(two["booking"]["id"]))
        .values(reference=shared)
    )
    await db_async.commit()
    two_token = f"{shared}-{_split(two['manage_token'], two['booking']['reference'])}"

    for receipt, token in ((one, one["manage_token"]), (two, two_token)):
        opened = await _open(async_client, token)
        assert opened.status_code == 200, opened.text
        assert opened.json()["id"] == receipt["booking"]["id"]


# --- older links -----------------------------------------------------------------------


async def test_old_links_keep_working(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    """A booking made before readable links: its legacy token and signed links open
    it, and no readable link does (it has no secret)."""
    _, receipt, _ = await _booked(db_async, async_client)
    booking = await _booking_for(db_async, receipt["booking"]["id"])
    legacy, legacy_hash = public.new_manage_token()
    booking.manage_token_hash = legacy_hash
    booking.manage_secret_hash = None
    await db_async.commit()

    assert (await _open(async_client, legacy)).status_code == 200
    signed = manage_link.mint(booking.id, booking.ends_at)
    assert (await _open(async_client, signed)).status_code == 200
    assert (await _open(async_client, receipt["manage_token"])).status_code == 404


async def test_a_new_booking_also_opens_by_signed_link(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    _, receipt, _ = await _booked(db_async, async_client)
    booking = await _booking_for(db_async, receipt["booking"]["id"])
    signed = manage_link.mint(booking.id, booking.ends_at)
    assert (await _open(async_client, signed)).status_code == 200


async def test_clearing_the_hashes_revokes_the_readable_link(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    _, receipt, _ = await _booked(db_async, async_client)
    token = receipt["manage_token"]
    booking = await _booking_for(db_async, receipt["booking"]["id"])
    booking.manage_token_hash = None
    booking.manage_secret_hash = None
    await db_async.commit()
    assert (await _open(async_client, token)).status_code == 404
