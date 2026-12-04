"""The business's deposit payment link on the provider allowlist (#1671 item 1). A new
link on any other host is refused with a 422 that names the accepted providers. A
stored link that is no longer listed is kept, flagged on the Studio profile, and never
offered to a customer as the deposit checkout."""

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings import deposit_payments
from src.bookings.models import BookingProfile
from src.bookings.schemas import link_host_allowed, normalise_payment_link
from src.payments.config import payments_settings
from tests.bookings.test_deposits import _deposit_studio
from tests.bookings.test_public_bookings import API, Studio, _studio

ALLOWED = "https://paypal.me/salon"
STORED_OFF_LIST = "https://evilpaypal.com/salon"
REFUSED = [
    "https://evilpaypal.com/salon",
    "https://paypal.com.evil.com/salon",
    "https://pay.example.test/deposit/salon",
    "https://checkout.stripe.com/c/pay/cs_test",
    # Browsers treat a backslash as a slash, so the host reached can be evil.com.
    "https://evil.com\\.paypal.com/pay",
    "https://paypal.com\\@evil.com/pay",
    "https://evil.com/\\paypal.com",
    "https://evil.com;.paypal.com/pay",
    "https://evil.com%2f.paypal.com/pay",
    "https://evil.com%5c.paypal.com/pay",
    "https://evil.com\t.paypal.com/pay",
    # A backslash or a control character is never part of a saved link (#2145).
    "https://paypal.me/salon\\evil",
    "https://paypal.me/salon\x01evil",
    "https://paypal.me/salon\x7fevil",
    "https://user@paypal.me/salon",
]


async def _put_link(
    client: httpx.AsyncClient, studio: Studio, link: str | None
) -> httpx.Response:
    return await client.put(
        f"{API}/org/profile",
        headers=studio.headers,
        json={
            "public_slug": studio.slug,
            "display_name": "Salon",
            "deposit_payment_link": link,
        },
    )


@pytest.mark.parametrize("link", REFUSED)
async def test_a_new_link_off_the_allowlist_is_refused_with_422(
    db_async: AsyncSession, async_client: httpx.AsyncClient, link: str
) -> None:
    studio = await _studio(db_async, async_client)
    response = await _put_link(async_client, studio, link)
    assert response.status_code == 422, response.text


async def test_a_refused_host_answers_422_naming_the_providers(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    response = await _put_link(async_client, studio, "https://evilpaypal.com/salon")
    assert response.status_code == 422, response.text
    for provider in (
        "wipayfinancial.com",
        "paypal.com",
        "buy.stripe.com",
        "square.link",
    ):
        assert provider in response.text


async def test_an_allowed_provider_link_is_saved(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    response = await _put_link(async_client, studio, ALLOWED)
    assert response.status_code == 200, response.text
    assert response.json()["deposit_payment_link"] == ALLOWED
    assert response.json()["payment_link_host_allowed"] is True


async def test_the_allowlist_comes_from_configuration(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(payments_settings, "PAYMENT_LINK_HOSTS", "example.test")
    studio = await _studio(db_async, async_client)
    accepted = await _put_link(async_client, studio, "https://pay.example.test/deposit")
    assert accepted.status_code == 200, accepted.text
    refused = await _put_link(async_client, studio, ALLOWED)
    assert refused.status_code == 422, refused.text


async def _store_link(db: AsyncSession, organisation_id: str, link: str | None) -> None:
    profile = await db.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == organisation_id)
    )
    assert profile is not None
    profile.deposit_payment_link = link
    await db.commit()


@pytest.mark.parametrize(
    ("stored", "allowed"),
    [
        (ALLOWED, True),
        ("https://buy.stripe.com/test_abc", True),
        (None, True),  # nothing to warn about
        (STORED_OFF_LIST, False),  # stored before the allowlist, or the list changed
        ("https://evil.com\\.paypal.com/pay", False),  # stored, and not a plain host
    ],
)
async def test_the_studio_profile_flags_a_stored_link_off_the_list(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    stored: str | None,
    allowed: bool,
) -> None:
    studio = await _studio(db_async, async_client)
    await _store_link(db_async, studio.org_id, stored)
    response = await async_client.get(f"{API}/org/profile", headers=studio.headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["deposit_payment_link"] == stored  # kept, not removed
    assert body["payment_link_host_allowed"] is allowed


async def test_a_put_that_leaves_a_stored_link_out_keeps_it_and_its_flag(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    await _store_link(db_async, studio.org_id, STORED_OFF_LIST)
    response = await async_client.put(
        f"{API}/org/profile",
        headers=studio.headers,
        json={"public_slug": studio.slug, "display_name": "Renamed"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["payment_link_host_allowed"] is False
    assert response.json()["deposit_payment_link"] == STORED_OFF_LIST


async def test_re_sending_the_stored_off_list_link_is_kept_but_a_new_one_is_refused(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    await _store_link(db_async, studio.org_id, STORED_OFF_LIST)
    kept = await _put_link(async_client, studio, STORED_OFF_LIST)
    assert kept.status_code == 200, kept.text
    changed = await _put_link(async_client, studio, "https://evilpaypal.com/other")
    assert changed.status_code == 422, changed.text


async def test_a_stored_link_off_the_list_is_still_the_deposit_checkout(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    """Live businesses keep working: a link saved before the allowlist is still offered to
    customers. Only the Studio flag (payment_link_host_allowed) shows it is off the list."""
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=ALLOWED)
    await _store_link(db_async, studio.org_id, STORED_OFF_LIST)
    profile = await db_async.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    route = await deposit_payments.deposit_route(db_async, profile)
    assert route is deposit_payments.BookingDepositRoute.PAYMENT_LINK
    response = await async_client.get(f"{API}/org/profile", headers=studio.headers)
    assert response.json()["payment_link_host_allowed"] is False


async def test_an_allowed_stored_link_is_still_the_deposit_checkout(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=ALLOWED)
    profile = await db_async.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    route = await deposit_payments.deposit_route(db_async, profile)
    assert route is deposit_payments.BookingDepositRoute.PAYMENT_LINK


# --- parser differentials (#2145): the shape check and the host check -------------


@pytest.mark.parametrize(
    "link",
    [
        "https://user@paypal.me/salon",  # a login in the address
        "https://paypal.me:443@evil.com/pay",  # port-shaped userinfo
        "https://user:secret@paypal.me/salon",
    ],
)
def test_the_shape_check_refuses_userinfo(link: str) -> None:
    with pytest.raises(ValueError):
        normalise_payment_link(link)


@pytest.mark.parametrize(
    "link",
    [
        "https://paypal.me/salon\\evil",  # a backslash anywhere in the address
        "https://paypal.me\\@evil.com/pay",  # userinfo split by a backslash
        "https://evil.com\\.paypal.com/pay",  # the listed name after a backslash
        "https://paypal.me/salon\x00",  # NUL
        "https://paypal.me/sa\x01lon",  # other C0 control characters
        "https://paypal.me/sa\x1flon",
        "https://paypal.me/salon\x7f",  # DEL
    ],
)
def test_a_backslash_or_control_character_is_refused(link: str) -> None:
    assert link_host_allowed(link) is False


@pytest.mark.parametrize(
    "link",
    [
        "https://evil.com\\.paypal.com/pay",
        "https://paypal.me\\@evil.com/pay",
        "https://evil.com/\\paypal.me",
        "https://evil.com;.paypal.me/pay",
        "https://evil.com%2f.paypal.me/pay",
        "https://evil.com%5c.paypal.me/pay",
        "https://paypal.me./salon",  # a trailing dot is not the listed name
        "https://рaypal.me/salon",  # Cyrillic a: an IDN look-alike
        "https://paypal．me/salon",  # full-width full stop
        "https://paypal.me\x00.evil.com/pay",
    ],
)
def test_the_host_check_refuses_parser_differentials(link: str) -> None:
    assert link_host_allowed(link) is False


@pytest.mark.parametrize(
    "link",
    [
        "https://PayPal.ME/salon",  # hosts are case-insensitive: the listed name
        "https://paypal.me/salon?next=https://evil.com",  # a query is not the host
        "https://paypal.me/salon#https://evil.com",  # nor is a fragment
    ],
)
def test_the_host_check_accepts_the_listed_host_in_any_case(link: str) -> None:
    assert link_host_allowed(link) is True


# --- ports and IP literals (#1671 item 1): the listed name on any other door -------


@pytest.mark.parametrize(
    "link",
    [
        "https://paypal.me:8443/salon",  # a port other than the default 443
        "https://paypal.com:80/pay",
        "https://paypal.me:0/salon",
    ],
)
def test_a_non_default_port_is_refused(link: str) -> None:
    assert link_host_allowed(link) is False


def test_the_default_https_port_is_accepted() -> None:
    assert link_host_allowed("https://paypal.me:443/salon") is True


@pytest.mark.parametrize(
    "link",
    [
        "https://203.0.113.5/pay",  # an IPv4 literal
        "https://2130706433/pay",  # a single number inet_aton reads as an address
        "https://[2001:db8::1]/pay",  # an IPv6 literal
        "https://user@203.0.113.5/pay",
    ],
)
def test_an_ip_literal_is_refused(link: str) -> None:
    assert link_host_allowed(link) is False
