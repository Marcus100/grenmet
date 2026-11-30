"""Event buyers are read from their contact (#1986, slice 4: the read switch).

A linked order shows its contact's current name, phone and email on every read that
shows a buyer (organiser order list and detail, attendees, the door's manifest and
admission, the outlet sale). An unlinked order shows its own columns. An erased
contact shows nothing, and never the order columns: an erasure must not be undone by
a copy the order still holds.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from typing import Any

import httpx
import pytest
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.contacts import service as contacts_service
from src.contacts.models import Contact
from src.database import async_engine
from src.events import buyer_contacts
from src.events.models import Order, Organiser
from src.organisations.models import MembershipRole
from tests.events.support import BASE, SessionFactory, client_with_real_roles
from tests.events.test_buyer_contacts import _contact_id_of, _run_backfill
from tests.events.test_buyer_contacts import _order as outlet_order
from tests.events.test_org_orders import ORG, _desk, _h
from tests.events.test_outlet import cash_event, open_till, outlet, sell
from tests.events.test_paid_orders import _shop
from tests.organisations.support import headers_for, make_org

COLUMN_NAME = "Column Name"
COLUMN_PHONE = "473-555-0100"
GONE_NAME = "Gone Walk"
GONE_PHONE = "473-555-0109"


async def _set_contact(db: AsyncSession, contact_id: str, **fields: str) -> None:
    contact = await db.get(Contact, contact_id)
    assert contact is not None
    for key, value in fields.items():
        setattr(contact, key, value)
    await db.commit()


async def _rewrite_columns(events_db: SessionFactory, order_id: uuid.UUID) -> None:
    """Put back the copies an order holds from before its contact was erased."""
    async with events_db() as events:
        row = await events.get(Order, order_id)
        assert row is not None
        row.buyer_name = GONE_NAME
        row.buyer_phone = GONE_PHONE
        await events.commit()


async def _count_statements[T](call: Callable[[], Awaitable[T]]) -> tuple[T, int]:
    statements: list[str] = []

    def record(*args: Any) -> None:
        statements.append(str(args[2]))

    event.listen(async_engine.sync_engine, "before_cursor_execute", record)
    try:
        result = await call()
    finally:
        event.remove(async_engine.sync_engine, "before_cursor_execute", record)
    return result, len(statements)


# --- the organiser desk ---------------------------------------------------------------


async def _desk_sale(
    events_db: SessionFactory, db_async: AsyncSession
) -> tuple[Any, dict[str, Any], str, str, str]:
    """A cash sale with tickets, on an organiser whose organisation is the desk's
    owner's, so the organiser's org zone can read it. Returns the staff, the event,
    the organisation id, the order id and the contact id (the sale links it)."""
    staff, event = await _walk_in_desk(events_db, db_async)
    order_id, _ = await _walk_in_sale(staff, event)
    contact_id = await _contact_id_of(events_db, uuid.UUID(order_id))
    assert contact_id is not None
    return staff, event, await _org_of(db_async), order_id, contact_id


async def _org_of(db: AsyncSession) -> str:
    organisation_id = await db.scalar(
        select(Organiser.organisation_id).where(Organiser.slug == "harbour-crew")
    )
    assert organisation_id is not None
    return organisation_id


async def _unlink(events_db: SessionFactory, order_id: str) -> None:
    async with events_db() as events:
        row = await events.get(Order, uuid.UUID(order_id))
        assert row is not None
        row.contact_id = None
        await events.commit()


@pytest.mark.asyncio
async def test_a_linked_order_shows_the_contacts_current_name_and_phone(
    db_async: AsyncSession, events_db: SessionFactory
) -> None:
    staff, event, org_id, order_id, contact_id = await _desk_sale(events_db, db_async)
    await _set_contact(
        db_async, contact_id, name="Marcia Current", phone="473-555-0199"
    )
    headers = headers_for(staff, org_id)

    async with await _desk() as client:
        listed = await client.get(
            f"{ORG}/events/{event['listing']}/orders", headers=headers
        )
        assert listed.status_code == 200, listed.text
        row = next(r for r in listed.json()["data"] if r["id"] == order_id)
        assert row["buyer_name"] == "Marcia Current"

        detail = await client.get(f"{ORG}/orders/{order_id}", headers=headers)
        assert detail.status_code == 200, detail.text
        assert detail.json()["buyer_name"] == "Marcia Current"
        assert detail.json()["buyer_phone"] == "473-555-0199"

        attendees = await client.get(
            f"{ORG}/events/{event['listing']}/attendees", headers=headers
        )
        assert attendees.status_code == 200, attendees.text
        assert {row["holder_name"] for row in attendees.json()["data"]} == {
            "Marcia Current"
        }


@pytest.mark.asyncio
async def test_an_unlinked_order_falls_back_to_its_own_columns(
    db_async: AsyncSession, events_db: SessionFactory
) -> None:
    staff, event, org_id, order_id, _ = await _desk_sale(events_db, db_async)
    await _unlink(events_db, order_id)
    headers = headers_for(staff, org_id)

    async with await _desk() as client:
        listed = await client.get(
            f"{ORG}/events/{event['listing']}/orders", headers=headers
        )
        row = next(r for r in listed.json()["data"] if r["id"] == order_id)
        assert row["buyer_name"] == "Marcia"

        detail = await client.get(f"{ORG}/orders/{order_id}", headers=headers)
        assert detail.json()["buyer_name"] == "Marcia"
        assert detail.json()["buyer_phone"] == "473-555-0101"

        attendees = await client.get(
            f"{ORG}/events/{event['listing']}/attendees", headers=headers
        )
        assert {row["holder_name"] for row in attendees.json()["data"]} == {"Marcia"}


@pytest.mark.asyncio
async def test_an_erased_contact_shows_nothing_and_never_the_order_columns(
    db_async: AsyncSession, events_db: SessionFactory
) -> None:
    staff, event, org_id, order_id, contact_id = await _desk_sale(events_db, db_async)
    contact = await db_async.get(Contact, contact_id)
    assert contact is not None
    await contacts_service.erase_contact(db_async, contact)
    await db_async.commit()
    await _rewrite_columns(events_db, uuid.UUID(order_id))
    headers = headers_for(staff, org_id)

    async with await _desk() as client:
        listed = await client.get(
            f"{ORG}/events/{event['listing']}/orders", headers=headers
        )
        row = next(r for r in listed.json()["data"] if r["id"] == order_id)
        assert row["buyer_name"] is None

        detail = await client.get(f"{ORG}/orders/{order_id}", headers=headers)
        body = detail.json()
        assert body["buyer_name"] is None
        assert body["buyer_phone"] is None
        assert body["buyer_email"] is None

        attendees = await client.get(
            f"{ORG}/events/{event['listing']}/attendees", headers=headers
        )
        assert {row["holder_name"] for row in attendees.json()["data"]} == {None}

    assert GONE_NAME not in listed.text + detail.text + attendees.text
    assert GONE_PHONE not in detail.text


@pytest.mark.asyncio
async def test_the_order_list_makes_the_same_queries_whatever_the_order_count(
    db_async: AsyncSession, events_db: SessionFactory
) -> None:
    shop = await _shop(db_async, events_db, allocation=40)
    for index in range(2):
        await outlet_order(events_db, shop, name=f"Buyer {index}", phone=COLUMN_PHONE)
    assert await _run_backfill(events_db) == 2

    async with await _desk() as client:

        async def fetch() -> httpx.Response:
            return await client.get(
                f"{ORG}/events/{shop.listing_id}/orders", headers=_h(shop)
            )

        small, small_queries = await _count_statements(fetch)
        assert small.json()["count"] == 2

        for index in range(2, 8):
            await outlet_order(events_db, shop, name=f"Buyer {index}", phone="473")
        assert await _run_backfill(events_db) == 6

        large, large_queries = await _count_statements(fetch)
        assert large.json()["count"] == 8
        assert len(large.json()["data"]) == 8

    assert large_queries == small_queries


# --- the door and the outlet --------------------------------------------------------


async def _walk_in_desk(
    events_db: SessionFactory, db_async: AsyncSession
) -> tuple[Any, dict[str, Any]]:
    """A cash event whose organiser belongs to an organisation, so sales link contacts."""
    staff, event = await cash_event(events_db, db_async)
    org = await make_org(
        db_async,
        f"Harbour Co {uuid.uuid4().hex[:6]}",
        members=((staff, MembershipRole.OWNER),),
        apps=("events",),
    )
    async with events_db() as events:
        organiser = await events.scalar(
            select(Organiser).where(Organiser.slug == "harbour-crew")
        )
        assert organiser is not None
        organiser.organisation_id = org.id
        await events.commit()
    await open_till(staff, event)
    return staff, event


async def _walk_in_sale(staff: Any, event: dict[str, Any]) -> tuple[str, str]:
    response = await sell(
        staff, event, 1, 2500, buyer_name="Marcia", buyer_phone="473-555-0101"
    )
    assert response.status_code == 201, response.text
    return response.json()["order_id"], response.json()["tickets"][0]["qr_token"]


@pytest.mark.asyncio
async def test_the_manifest_admission_and_outlet_show_the_contacts_current_name(
    events_db: SessionFactory, db_async: AsyncSession
) -> None:
    staff, event = await _walk_in_desk(events_db, db_async)
    order_id, qr_token = await _walk_in_sale(staff, event)
    contact_id = await _contact_id_of(events_db, uuid.UUID(order_id))
    assert contact_id is not None
    await _set_contact(
        db_async, contact_id, name="Marcia Current", phone="473-555-0199"
    )

    async with client_with_real_roles(staff) as client:
        manifest = await client.get(f"{BASE}/manage/{event['listing']}/manifest")
        assert manifest.status_code == 200, manifest.text
        assert {row["holder_name"] for row in manifest.json()["rows"]} == {
            "Marcia Current"
        }

        admitted = await client.post(
            f"{BASE}/manage/{event['listing']}/admissions", json={"code": qr_token}
        )
        assert admitted.status_code == 200, admitted.text
        assert admitted.json()["holder_name"] == "Marcia Current"

        sold = await client.get(outlet(event, f"/sales/{order_id}"))
        assert sold.status_code == 200, sold.text
        assert sold.json()["buyer_name"] == "Marcia Current"
        assert sold.json()["buyer_phone"] == "473-555-0199"


@pytest.mark.asyncio
async def test_an_erased_walk_in_is_blank_at_the_door_and_the_outlet(
    events_db: SessionFactory, db_async: AsyncSession
) -> None:
    staff, event = await _walk_in_desk(events_db, db_async)
    order_id, qr_token = await _walk_in_sale(staff, event)
    contact_id = await _contact_id_of(events_db, uuid.UUID(order_id))
    assert contact_id is not None
    contact = await db_async.get(Contact, contact_id)
    assert contact is not None
    await contacts_service.erase_contact(db_async, contact)
    await db_async.commit()
    await _rewrite_columns(events_db, uuid.UUID(order_id))

    async with client_with_real_roles(staff) as client:
        manifest = await client.get(f"{BASE}/manage/{event['listing']}/manifest")
        assert {row["holder_name"] for row in manifest.json()["rows"]} == {None}

        admitted = await client.post(
            f"{BASE}/manage/{event['listing']}/admissions", json={"code": qr_token}
        )
        assert admitted.status_code == 200, admitted.text
        assert admitted.json()["holder_name"] is None

        sold = await client.get(outlet(event, f"/sales/{order_id}"))
        assert sold.json()["buyer_name"] is None
        assert sold.json()["buyer_phone"] is None

    assert GONE_NAME not in manifest.text + admitted.text + sold.text
    assert GONE_PHONE not in sold.text


# --- the pure rule -------------------------------------------------------------------


def test_a_linked_order_reads_only_its_contact() -> None:
    order = Order(buyer_name=COLUMN_NAME, buyer_phone=COLUMN_PHONE, contact_id="con_x")
    contacts = {
        "con_x": buyer_contacts.BuyerContact(
            name="Now", phone=None, email="now@example.com", erased=False
        )
    }
    view = buyer_contacts.buyer_view(order, contacts)
    assert view.linked and not view.erased
    assert (view.name, view.phone, view.email) == ("Now", None, "now@example.com")


def test_an_erased_linked_order_has_no_values_at_all() -> None:
    order = Order(buyer_name=COLUMN_NAME, buyer_phone=COLUMN_PHONE, contact_id="con_x")
    contacts = {
        "con_x": buyer_contacts.BuyerContact(
            name=None, phone=None, email=None, erased=True
        )
    }
    view = buyer_contacts.buyer_view(order, contacts)
    assert view.linked and view.erased
    assert (view.name, view.phone, view.email) == (None, None, None)


def test_an_unlinked_order_reads_its_columns() -> None:
    order = Order(buyer_name=COLUMN_NAME, buyer_phone=COLUMN_PHONE, contact_id=None)
    view = buyer_contacts.buyer_view(order, {})
    assert not view.linked and not view.erased
    assert (view.name, view.phone, view.email) == (COLUMN_NAME, COLUMN_PHONE, None)
