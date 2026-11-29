"""Short booking references (issue #1952, slice 1): ``BBB-1001`` style references.

Covers the prefix rule, the per-business numbering on every booking route, the
additive fields on the Studio and customer responses, Studio search, the rule that a
reference is never a manage credential, and the batched backfill migration.
"""

import re
from types import ModuleType

import httpx
import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings import references
from src.bookings.models import Booking, BookingProfile
from src.database import engine
from tests.bookings.test_public_bookings import (
    API,
    _book,
    _slots,
    _studio,
)
from tests.bookings.test_studio_create import _create

REFERENCE = re.compile(r"^[A-Z]{3}-\d+$")
MIGRATION = "bookingshortrefs20261129"


@pytest.mark.parametrize(
    ("slug", "prefix"),
    [
        ("babydoll-beauty-bar", "BBB"),
        ("babydoll", "BBA"),
        ("ab-c", "ACA"),
        ("a", "AAX"),
        ("salon-3f9a2c", "SFS"),
        ("123-456", "BKG"),
        ("", "BKG"),
    ],
)
def test_prefix_follows_the_slug(slug: str, prefix: str) -> None:
    assert references.prefix_for_slug(slug) == prefix


def test_reference_is_prefix_dash_number() -> None:
    assert references.format_reference("BBB", 1042) == "BBB-1042"


def test_query_is_trimmed_and_upper_cased() -> None:
    assert references.normalise_query("  bbb-1042 ") == "BBB-1042"


def _migration_module() -> ModuleType:
    """The migration's own copy of the prefix rule must match the app's."""
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(MIGRATION)
    assert target is not None
    return target.module


def test_migration_copy_of_the_prefix_rule_matches_the_app() -> None:
    module = _migration_module()
    for slug in ("babydoll-beauty-bar", "babydoll", "ab-c", "a", "123-456", ""):
        assert module._prefix_for_slug(slug) == references.prefix_for_slug(slug)


async def test_each_booking_gets_the_next_number_for_its_business(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    first = await _book(async_client, studio, slots[0])
    # Three hours on: clear of the first booking's service, buffers included.
    second = await _book(async_client, studio, slots[6])
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text

    prefix = references.prefix_for_slug(studio.slug)
    first_ref = first.json()["booking"]["reference"]
    second_ref = second.json()["booking"]["reference"]
    assert REFERENCE.match(first_ref)
    assert first_ref == f"{prefix}-1001"
    assert second_ref == f"{prefix}-1002"

    profile = await db_async.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    assert profile.reference_prefix == prefix
    assert profile.reference_next == 1003


async def test_studio_entry_gets_a_reference_too(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    response = await _create(async_client, studio, slots[0])
    assert response.status_code == 201, response.text
    reference = response.json()["reference"]
    assert reference == f"{references.prefix_for_slug(studio.slug)}-1001"


async def test_studio_detail_and_agenda_show_the_reference(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    booked = await _book(async_client, studio, slots[0])
    booking_id = booked.json()["booking"]["id"]
    reference = booked.json()["booking"]["reference"]

    detail = await async_client.get(
        f"{API}/org/bookings/{booking_id}", headers=studio.headers
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["reference"] == reference

    day = await async_client.get(
        f"{API}/org/agenda",
        headers=studio.headers,
        params={"from_date": slots[0][:10], "to_date": slots[0][:10]},
    )
    assert day.status_code == 200, day.text
    items = [item for group in day.json()["days"] for item in group["bookings"]]
    assert [item["reference"] for item in items] == [reference]


async def test_customer_sees_the_reference_on_the_manage_page(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    receipt = (await _book(async_client, studio, slots[0])).json()
    response = await async_client.get(
        f"{API}/public/bookings/{receipt['manage_token']}"
    )
    assert response.status_code == 200, response.text
    assert response.json()["reference"] == receipt["booking"]["reference"]


async def test_search_finds_the_booking_whatever_the_case(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    booked = (await _book(async_client, studio, slots[0])).json()["booking"]

    for typed in (
        booked["reference"],
        booked["reference"].lower(),
        f" {booked['reference']} ",
    ):
        found = await async_client.get(
            f"{API}/org/bookings/search",
            headers=studio.headers,
            params={"reference": typed},
        )
        assert found.status_code == 200, found.text
        assert [item["id"] for item in found.json()] == [booked["id"]]

    missing = await async_client.get(
        f"{API}/org/bookings/search",
        headers=studio.headers,
        params={"reference": "ZZZ-9999"},
    )
    assert missing.status_code == 200
    assert missing.json() == []


async def test_search_never_finds_another_organisations_booking(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    ours = await _studio(db_async, async_client)
    theirs = await _studio(db_async, async_client)
    slots = await _slots(async_client, ours)
    booked = (await _book(async_client, ours, slots[0])).json()["booking"]

    found = await async_client.get(
        f"{API}/org/bookings/search",
        headers=theirs.headers,
        params={"reference": booked["reference"]},
    )
    assert found.status_code == 200, found.text
    assert found.json() == []


async def test_search_needs_a_reference(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    empty = await async_client.get(
        f"{API}/org/bookings/search", headers=studio.headers, params={"reference": ""}
    )
    assert empty.status_code == 422


async def test_a_reference_is_not_a_manage_credential(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    receipt = (await _book(async_client, studio, slots[0])).json()
    reference = receipt["booking"]["reference"]

    # Typed where a manage token goes, a reference opens nothing: it is too short to
    # be a token (422) and the token route never looks it up.
    as_token = await async_client.get(f"{API}/public/bookings/{reference}")
    assert as_token.status_code in (404, 422), as_token.text
    # The real token still works.
    real = await async_client.get(f"{API}/public/bookings/{receipt['manage_token']}")
    assert real.status_code == 200, real.text


async def test_the_decoy_receipt_carries_a_reference_shaped_like_a_real_one(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    response = await _book(async_client, studio, slots[0], website="filled-by-a-bot")
    assert response.status_code == 201, response.text
    decoy = response.json()["booking"]["reference"]
    assert REFERENCE.match(decoy)
    assert decoy.startswith(references.prefix_for_slug(studio.slug))


async def test_a_decoy_does_not_use_up_a_real_reference(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    decoy = await _book(async_client, studio, slots[0], website="filled-by-a-bot")
    assert decoy.status_code == 201, decoy.text
    real = await _book(async_client, studio, slots[0])
    assert real.status_code == 201, real.text

    # The decoy took no number and stored nothing: the first real booking is 1001.
    assert real.json()["booking"]["reference"] == (
        f"{references.prefix_for_slug(studio.slug)}-1001"
    )
    profile = await db_async.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    assert profile.reference_next == 1002


async def test_backfill_numbers_existing_bookings_once(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    for slot in (slots[0], slots[6]):
        assert (await _book(async_client, studio, slot)).status_code == 201

    # Put the business back as the migration found it: no references yet.
    await db_async.execute(
        update(Booking)
        .where(Booking.organisation_id == studio.org_id)
        .values(reference=None)
    )
    await db_async.execute(
        update(BookingProfile)
        .where(BookingProfile.organisation_id == studio.org_id)
        .values(reference_prefix=None, reference_next=1001)
    )
    await db_async.commit()

    module = _migration_module()
    _run_backfill(module)
    _run_backfill(module)  # a second run finds nothing to do

    rows = list(
        await db_async.scalars(
            select(Booking)
            .where(Booking.organisation_id == studio.org_id)
            .order_by(Booking.created_at, Booking.id)
            .execution_options(populate_existing=True)
        )
    )
    prefix = references.prefix_for_slug(studio.slug)
    assert [row.reference for row in rows] == [f"{prefix}-1001", f"{prefix}-1002"]
    profile = await db_async.scalar(
        select(BookingProfile)
        .where(BookingProfile.organisation_id == studio.org_id)
        .execution_options(populate_existing=True)
    )
    assert profile is not None
    assert profile.reference_prefix == prefix
    assert profile.reference_next == 1003


def _run_backfill(module: ModuleType) -> None:
    """Run the backfill as alembic does: inside its transaction, on a sync connection."""
    with engine.connect() as raw:
        raw.commit()
        context = MigrationContext.configure(raw)
        with Operations.context(context), context.begin_transaction():
            module._backfill()
        raw.commit()
