"""Per-provider price and length (#2054, gap 6: senior and junior stylists).

A provider can set their own price and length for a service (``provider_service``).
Null means the service's own value. Availability, the booking's snapshot, the deposit,
the "any provider" choice, the storefront's from-range, reschedule and the Studio
routes all read the offer through ``offers.effective_offer``.
"""

import uuid
from datetime import datetime, timedelta

import httpx
import pytest
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings import deposit_payments, offers
from src.bookings.models import Booking, BookingProfile
from src.utils.datetime import utc_now
from tests.bookings.booking_day import DAY, utc_at, utc_iso
from tests.bookings.test_public_bookings import (
    API,
    Studio,
    _book,
    _booking_for,
    _studio,
)


def _offer_url(studio: Studio, index: int = 0) -> str:
    return (
        f"{API}/org/providers/{studio.provider_ids[index]}"
        f"/services/{studio.service_id}/offer"
    )


async def _set_offer(
    client: httpx.AsyncClient,
    studio: Studio,
    index: int = 0,
    *,
    price_minor: int | None = None,
    duration_min: int | None = None,
) -> httpx.Response:
    return await client.put(
        _offer_url(studio, index),
        headers=studio.headers,
        json={"price_minor": price_minor, "duration_min": duration_min},
    )


async def _availability(
    client: httpx.AsyncClient, studio: Studio, **params: object
) -> dict[str, object]:
    response = await client.get(
        f"{API}/public/{studio.slug}/availability",
        params={
            "service_id": studio.service_id,
            "first_day": DAY,
            "last_day": DAY,
            **params,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _minutes(start: str, end: str) -> int:
    delta = datetime.fromisoformat(end) - datetime.fromisoformat(start)
    return int(delta.total_seconds() // 60)


async def test_an_offer_is_set_read_back_and_validated(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)

    response = await _set_offer(
        async_client, studio, price_minor=30000, duration_min=90
    )
    listed = await async_client.get(
        f"{API}/org/providers/{studio.provider_ids[0]}/offers", headers=studio.headers
    )

    assert response.status_code == 200, response.text
    assert response.json()["effective_price_minor"] == 30000
    assert response.json()["effective_duration_min"] == 90
    assert listed.status_code == 200, listed.text
    [row] = listed.json()
    assert row["service_id"] == studio.service_id
    assert row["price_minor"] == 30000
    assert row["duration_min"] == 90
    for bad in ({"price_minor": -1}, {"duration_min": 4}, {"duration_min": 721}):
        refused = await async_client.put(
            _offer_url(studio),
            headers=studio.headers,
            json={"price_minor": None, "duration_min": None, **bad},
        )
        assert refused.status_code == 422, (bad, refused.text)


async def test_a_partial_offer_update_changes_only_the_fields_sent(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    # #2204: sending only one field must not clear the other.
    studio = await _studio(db_async, async_client)
    assert (
        await _set_offer(async_client, studio, price_minor=30000, duration_min=90)
    ).status_code == 200

    only_price = await async_client.put(
        _offer_url(studio), headers=studio.headers, json={"price_minor": 35000}
    )
    assert only_price.status_code == 200, only_price.text
    assert only_price.json()["price_minor"] == 35000
    assert only_price.json()["duration_min"] == 90

    only_length = await async_client.put(
        _offer_url(studio), headers=studio.headers, json={"duration_min": 60}
    )
    assert only_length.status_code == 200, only_length.text
    assert only_length.json()["price_minor"] == 35000
    assert only_length.json()["duration_min"] == 60

    # An explicit null still clears that one field.
    cleared_price = await async_client.put(
        _offer_url(studio),
        headers=studio.headers,
        json={"price_minor": None},
    )
    assert cleared_price.status_code == 200, cleared_price.text
    assert cleared_price.json()["price_minor"] is None
    assert cleared_price.json()["duration_min"] == 60


async def test_an_offer_needs_a_service_the_provider_offers(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    # Take the service off the provider: the offer is then for nothing.
    await async_client.patch(
        f"{API}/org/providers/{studio.provider_ids[0]}",
        headers=studio.headers,
        json={"service_ids": []},
    )

    response = await _set_offer(async_client, studio, price_minor=30000)

    assert response.status_code == 404, response.text


async def test_the_provider_own_length_drives_their_slots(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2)
    assert (
        await _set_offer(async_client, studio, 0, duration_min=60)
    ).status_code == 200

    short = await _availability(
        async_client, studio, provider_id=studio.provider_ids[0]
    )
    long = await _availability(async_client, studio, provider_id=studio.provider_ids[1])

    first_short = short["slots"][0]
    first_long = long["slots"][0]
    assert _minutes(first_short["starts_at"], first_short["ends_at"]) == 60
    assert _minutes(first_long["starts_at"], first_long["ends_at"]) == 120


async def test_any_provider_slots_carry_each_providers_price_and_length(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2)
    assert (
        await _set_offer(async_client, studio, 1, price_minor=15000, duration_min=60)
    ).status_code == 200

    availability = await _availability(async_client, studio)

    first = availability["slots"][0]
    assert first["starts_at"] == utc_iso(9, 30)
    offers = {offer["provider_id"]: offer for offer in first["offers"]}
    assert set(offers) == set(studio.provider_ids)
    own = offers[studio.provider_ids[0]]
    named = offers[studio.provider_ids[1]]
    assert (own["price_minor"], own["duration_min"]) == (21000, 120)
    assert (named["price_minor"], named["duration_min"]) == (15000, 60)
    assert named["ends_at"] == utc_iso(10, 30)
    # The slot's own end is the earliest provider's end.
    assert first["ends_at"] == utc_iso(10, 30)


async def test_a_named_provider_booking_snapshots_that_providers_offer(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2)
    assert (
        await _set_offer(async_client, studio, 1, price_minor=15000, duration_min=60)
    ).status_code == 200
    starts_at = utc_iso(9, 30)

    made = await _book(
        async_client, studio, starts_at, provider_id=studio.provider_ids[1]
    )

    assert made.status_code == 201, made.text
    booking = await _booking_for(db_async, made.json()["booking"]["id"])
    assert booking.price_minor == 15000
    assert booking.ends_at == utc_at(10, 30)
    assert booking.blocked_until - booking.ends_at == timedelta(minutes=15)


async def test_an_any_provider_booking_takes_the_booked_providers_offer(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2)
    assert (
        await _set_offer(async_client, studio, 1, price_minor=15000, duration_min=60)
    ).status_code == 200

    made = await _book(async_client, studio, utc_iso(9, 30))

    assert made.status_code == 201, made.text
    booking = await _booking_for(db_async, made.json()["booking"]["id"])
    expected = {
        str(studio.provider_ids[0]): (21000, timedelta(minutes=120)),
        str(studio.provider_ids[1]): (15000, timedelta(minutes=60)),
    }
    price, length = expected[str(booking.provider_id)]
    assert booking.price_minor == price
    assert booking.ends_at - booking.starts_at == length


async def test_a_percentage_deposit_is_taken_from_the_overridden_price(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(
        db_async,
        async_client,
        deposit_collection="business",
        deposit_instructions="Pay by bank transfer",
        deposit_mode="percent",
        deposit_percent=50,
    )
    assert (
        await _set_offer(async_client, studio, 0, price_minor=30000)
    ).status_code == 200

    made = await _book(
        async_client,
        studio,
        utc_iso(9, 30),
        provider_id=studio.provider_ids[0],
    )

    assert made.status_code == 201, made.text
    booking = await _booking_for(db_async, made.json()["booking"]["id"])
    # 50% of EC$300, not of the service's EC$210.
    assert booking.deposit_to_business_minor == 15000


async def test_the_storefront_shows_the_from_range_of_the_offers(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2)
    assert (
        await _set_offer(async_client, studio, 0, price_minor=30000, duration_min=90)
    ).status_code == 200

    page = await async_client.get(f"{API}/public/{studio.slug}")

    assert page.status_code == 200, page.text
    [shown] = page.json()["services"]
    assert shown["price_minor"] == 21000
    assert shown["price_max_minor"] == 30000
    assert shown["duration_min"] == 90
    assert shown["duration_max_min"] == 120
    # The providers charge different prices, so the storefront says "From".
    assert shown["price_varies"] is True


async def test_clearing_an_offer_falls_back_to_the_service(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2)
    assert (
        await _set_offer(async_client, studio, 0, price_minor=30000, duration_min=60)
    ).status_code == 200

    cleared = await async_client.delete(_offer_url(studio), headers=studio.headers)

    assert cleared.status_code == 204, cleared.text
    listed = await async_client.get(
        f"{API}/org/providers/{studio.provider_ids[0]}/offers", headers=studio.headers
    )
    assert listed.json() == []
    slots = await _availability(
        async_client, studio, provider_id=studio.provider_ids[0]
    )
    first = slots["slots"][0]
    assert _minutes(first["starts_at"], first["ends_at"]) == 120
    page = await async_client.get(f"{API}/public/{studio.slug}")
    [shown] = page.json()["services"]
    assert shown["price_max_minor"] is None
    assert shown["duration_max_min"] is None


async def test_another_organisation_cannot_edit_an_offer(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    owner = await _studio(db_async, async_client)
    other = await _studio(db_async, async_client)
    url = _offer_url(owner)

    put = await async_client.put(
        url,
        headers=other.headers,
        json={"price_minor": 1, "duration_min": None},
    )
    delete = await async_client.delete(url, headers=other.headers)

    assert put.status_code == 404, put.text
    assert delete.status_code == 404, delete.text
    listed = await async_client.get(
        f"{API}/org/providers/{owner.provider_ids[0]}/offers",
        headers=owner.headers,
    )
    assert listed.json() == []


async def test_reschedule_keeps_the_booked_price_and_length(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    assert (
        await _set_offer(async_client, studio, 0, price_minor=30000, duration_min=60)
    ).status_code == 200
    made = await _book(async_client, studio, utc_iso(9, 30))
    assert made.status_code == 201, made.text
    token = made.json()["manage_token"]
    # The business changes the offer after the booking was made.
    assert (
        await _set_offer(async_client, studio, 0, price_minor=15000, duration_min=90)
    ).status_code == 200
    target = utc_iso(13, 30)

    moved = await async_client.post(
        f"{API}/public/bookings/{token}/reschedule", json={"starts_at": target}
    )

    assert moved.status_code == 200, moved.text
    booking = await _booking_for(db_async, made.json()["booking"]["id"])
    assert booking.starts_at == utc_at(13, 30)
    assert booking.price_minor == 30000
    assert booking.ends_at - booking.starts_at == timedelta(minutes=60)


async def test_editing_a_providers_services_keeps_its_offers(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    assert (
        await _set_offer(async_client, studio, 0, price_minor=30000)
    ).status_code == 200

    edited = await async_client.patch(
        f"{API}/org/providers/{studio.provider_ids[0]}",
        headers=studio.headers,
        json={"service_ids": [studio.service_id]},
    )

    assert edited.status_code == 200, edited.text
    listed = await async_client.get(
        f"{API}/org/providers/{studio.provider_ids[0]}/offers", headers=studio.headers
    )
    assert [row["price_minor"] for row in listed.json()] == [30000]


async def test_a_staff_booking_takes_the_providers_offer(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    assert (
        await _set_offer(async_client, studio, 0, price_minor=15000, duration_min=60)
    ).status_code == 200
    body = {
        "service_id": studio.service_id,
        "provider_id": studio.provider_ids[0],
        "starts_at": utc_iso(9, 30),
        "customer_name": "Walk In",
        "customer_email": None,
        "customer_phone": "+1 473 555 0199",
        "send_confirmation": False,
    }

    response = await async_client.post(
        f"{API}/org/bookings",
        headers={**studio.headers, "Idempotency-Key": uuid.uuid4().hex},
        json=body,
    )

    assert response.status_code == 201, response.text
    booking = await _booking_for(db_async, response.json()["id"])
    assert booking.price_minor == 15000
    assert booking.ends_at == utc_at(10, 30)


async def test_a_booking_with_another_provider_keeps_the_service_price(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2)
    assert (
        await _set_offer(async_client, studio, 0, price_minor=30000)
    ).status_code == 200
    made = await _book(
        async_client, studio, utc_iso(9, 30), provider_id=studio.provider_ids[1]
    )
    assert made.status_code == 201, made.text

    rows = list(
        await db_async.scalars(
            select(Booking).where(Booking.id == uuid.UUID(made.json()["booking"]["id"]))
        )
    )
    assert [row.price_minor for row in rows] == [21000]


async def test_a_provider_missing_from_the_price_map_is_left_out_not_a_500(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Availability reads the slots and then the offers in two queries; a provider
    # deactivated in between must not turn the answer into a 500, and the slot must
    # describe only the provider whose offer survived (ids, offers and end agree).
    studio = await _studio(db_async, async_client, providers=2)
    kept = studio.provider_ids[0]
    real = offers.provider_offers

    async def only_first_provider(
        session: AsyncSession, organisation_id: str, service_id: uuid.UUID
    ) -> dict[uuid.UUID, offers.Offer]:
        found = await real(session, organisation_id, service_id)
        return {pid: offer for pid, offer in found.items() if str(pid) == kept}

    monkeypatch.setattr(offers, "provider_offers", only_first_provider)
    availability = await _availability(async_client, studio)

    assert availability["slots"], "the surviving provider still has slots"
    first = availability["slots"][0]
    assert first["provider_ids"] == [kept]
    assert [offer["provider_id"] for offer in first["offers"]] == [kept]
    assert first["ends_at"] == first["offers"][0]["ends_at"]


async def test_a_slot_with_no_surviving_offer_is_not_offered(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client, providers=2)

    async def no_offers(*_args: object) -> dict[uuid.UUID, offers.Offer]:
        return {}

    monkeypatch.setattr(offers, "provider_offers", no_offers)
    availability = await _availability(async_client, studio)

    assert availability["slots"] == []


async def test_the_home_page_card_says_from_when_the_providers_differ(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2, listed=True)
    await db_async.execute(
        update(BookingProfile)
        .where(BookingProfile.organisation_id == studio.org_id)
        .values(listing_approved_at=utc_now())
    )
    await db_async.commit()
    assert (
        await _set_offer(async_client, studio, 1, price_minor=30000)
    ).status_code == 200

    listing = await async_client.get(f"{API}/public/businesses")

    assert listing.status_code == 200, listing.text
    [card] = [i for i in listing.json()["items"] if i["slug"] == studio.slug]
    [featured] = card["featured_services"]
    assert featured["price_minor"] == 21000
    assert featured["price_varies"] is True


async def test_a_deposit_that_appears_after_the_quote_needs_the_proof(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The quote (price_booking) sees no deposit, so the emailed-code gate does not
    # run. The offer then changes before the booking is created, and the create-time
    # deposit is due. The booking must be refused, not made without the proof.
    studio = await _studio(db_async, async_client)
    calls: list[object] = []

    async def deposit_after_quote(*_args: object, **kwargs: object) -> int:
        calls.append(kwargs.get("price_minor"))
        return 0 if len(calls) == 1 else 15000

    monkeypatch.setattr(deposit_payments, "amount_due", deposit_after_quote)

    made = await _book(async_client, studio, utc_iso(9, 30))

    assert made.status_code == 403, made.text
    assert "email_verification_required" in made.text
    stored = await db_async.scalar(
        select(func.count())
        .select_from(Booking)
        .where(Booking.organisation_id == studio.org_id)
    )
    assert stored == 0


async def test_the_storefront_says_from_when_the_lengths_differ(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2)
    assert (
        await _set_offer(async_client, studio, 0, duration_min=90)
    ).status_code == 200

    page = await async_client.get(f"{API}/public/{studio.slug}")

    [shown] = page.json()["services"]
    assert shown["duration_min"] == 90
    assert shown["duration_max_min"] == 120
    assert shown["duration_varies"] is True
    # Only the price is the same for both, so it is not a starting price.
    assert shown["price_varies"] is False


async def test_a_price_only_offer_does_not_make_the_length_vary(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, providers=2)
    assert (
        await _set_offer(async_client, studio, 0, price_minor=30000)
    ).status_code == 200

    page = await async_client.get(f"{API}/public/{studio.slug}")

    [shown] = page.json()["services"]
    assert shown["duration_varies"] is False
    assert shown["duration_max_min"] is None
    assert shown["price_varies"] is True


async def test_the_featured_service_says_from_when_the_lengths_differ(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, listed=True, providers=2)
    await db_async.execute(
        update(BookingProfile)
        .where(BookingProfile.organisation_id == studio.org_id)
        .values(listing_approved_at=utc_now())
    )
    await db_async.commit()
    assert (
        await _set_offer(async_client, studio, 0, duration_min=45)
    ).status_code == 200

    listing = await async_client.get(f"{API}/public/businesses")

    assert listing.status_code == 200, listing.text
    [card] = [i for i in listing.json()["items"] if i["slug"] == studio.slug]
    [featured] = card["featured_services"]
    assert featured["duration_min"] == 45
    assert featured["duration_varies"] is True
