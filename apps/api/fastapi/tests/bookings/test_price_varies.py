""" "From" prices (#2054): a service whose price can be higher is shown as "From EC$X".

The flag is set in Studio, shown on the booking page, the home page card, the
customer's booking and the Studio's, and copied onto each booking when it is made so a
later edit to the service never changes what a booking says. Deposits still use the
price itself.
"""

import httpx
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings.models import BookingProfile
from src.utils.datetime import utc_now
from tests.bookings.test_public_bookings import API, _book, _slots, _studio


async def _set_varies(
    client: httpx.AsyncClient, studio, value: object
) -> httpx.Response:
    return await client.patch(
        f"{API}/org/services/{studio.service_id}",
        headers=studio.headers,
        json={"price_varies": value},
    )


async def test_a_service_starts_with_a_fixed_price(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    services = await async_client.get(f"{API}/org/services", headers=studio.headers)
    assert services.status_code == 200, services.text
    assert [s["price_varies"] for s in services.json()] == [False]


async def test_studio_marks_a_from_price_and_the_booking_page_shows_it(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)

    response = await _set_varies(async_client, studio, True)

    assert response.status_code == 200, response.text
    assert response.json()["price_varies"] is True
    page = await async_client.get(f"{API}/public/{studio.slug}")
    assert page.status_code == 200, page.text
    [shown] = page.json()["services"]
    assert shown["price_varies"] is True
    assert shown["price_minor"] == 21000


async def test_null_is_refused_rather_than_written(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)

    response = await _set_varies(async_client, studio, None)

    assert response.status_code == 422, response.text


async def test_a_booking_keeps_the_flag_it_was_made_with(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    assert (await _set_varies(async_client, studio, True)).status_code == 200
    starts_at = (await _slots(async_client, studio))[0]
    made = await _book(async_client, studio, starts_at)
    assert made.status_code == 201, made.text
    booking = made.json()["booking"]
    assert booking["price_varies"] is True

    # The business later fixes the price: the booking still says "from".
    assert (await _set_varies(async_client, studio, False)).status_code == 200
    detail = await async_client.get(
        f"{API}/org/bookings/{booking['id']}", headers=studio.headers
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["price_varies"] is True


async def test_the_home_page_card_says_from(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client, listed=True)
    await db_async.execute(
        update(BookingProfile)
        .where(BookingProfile.organisation_id == studio.org_id)
        .values(listing_approved_at=utc_now())
    )
    await db_async.commit()
    assert (await _set_varies(async_client, studio, True)).status_code == 200

    listing = await async_client.get(f"{API}/public/businesses")

    assert listing.status_code == 200, listing.text
    [card] = [i for i in listing.json()["items"] if i["slug"] == studio.slug]
    assert [s["price_varies"] for s in card["featured_services"]] == [True]
