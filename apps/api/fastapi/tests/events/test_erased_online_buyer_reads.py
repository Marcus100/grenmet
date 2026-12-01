"""An erased online buyer is not identified on any organiser read (#2103).

The order keeps ``user_id`` after its contact is erased. No organiser read may use
that account link to show the buyer's email or name once the contact is erased, on
any projection: the order list, the order detail, the attendees and the door.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.contacts import service as contacts_service
from src.contacts.models import Contact
from src.events.models import Order
from tests.events.support import SessionFactory
from tests.events.test_buyer_contacts import _order as outlet_order
from tests.events.test_buyer_read_switch import _desk
from tests.events.test_online_buyer_contacts import (
    _contact_of,
    _free,
    _idem,
    make_verified_user,
)
from tests.events.test_org_orders import ORG, _h
from tests.events.test_paid_orders import _order as claim
from tests.events.test_paid_orders import _shop


async def _claimed_then_erased(
    db_async: AsyncSession, events_db: SessionFactory
) -> tuple[object, uuid.UUID, str]:
    """A free online claim by a verified account, then its contact erased.
    Returns (shop, order id, buyer email)."""
    shop = await _shop(db_async, events_db)
    await _free(events_db, shop)
    buyer = await make_verified_user(db_async)
    response = await claim(buyer, shop, 1, key=_idem("erased-read"))
    assert response.status_code == 201, response.text
    contact_id = await _contact_of(events_db, response.json()["id"])
    assert contact_id is not None
    contact = await db_async.get(Contact, contact_id)
    assert contact is not None
    await contacts_service.erase_contact(db_async, contact)
    await db_async.commit()
    return shop, uuid.UUID(response.json()["id"]), buyer.email


@pytest.mark.asyncio
async def test_an_erased_linked_online_buyer_shows_no_account_identity(
    db_async: AsyncSession, events_db: SessionFactory
) -> None:
    shop, order_id, email = await _claimed_then_erased(db_async, events_db)

    async with await _desk() as client:
        listed = await client.get(
            f"{ORG}/events/{shop.listing_id}/orders", headers=_h(shop)
        )
        assert listed.status_code == 200, listed.text
        detail = await client.get(f"{ORG}/orders/{order_id}", headers=_h(shop))
        assert detail.status_code == 200, detail.text
        attendees = await client.get(
            f"{ORG}/events/{shop.listing_id}/attendees", headers=_h(shop)
        )
        assert attendees.status_code == 200, attendees.text

    assert detail.json()["buyer_email"] is None
    assert detail.json()["buyer_name"] is None
    assert {row["holder_name"] for row in attendees.json()["data"]} == {None}
    assert email not in listed.text + detail.text + attendees.text


@pytest.mark.asyncio
async def test_an_unlinked_order_of_an_erased_buyer_shows_no_account_email(
    db_async: AsyncSession, events_db: SessionFactory
) -> None:
    """The order was refused a contact (the contact was linked to another account
    at claim time), so it holds only the account link. The buyer's contact is then
    erased: the account's email must not reach the organiser through the link."""
    shop = await _shop(db_async, events_db, allocation=20)
    buyer = await make_verified_user(db_async)
    order_id = await outlet_order(
        events_db, shop, channel="online", user_id=buyer.id, name="Ben"
    )
    contact = await contacts_service.upsert_contact(
        db_async, shop.organisation_id, email=buyer.email, source="bookings"
    )
    await db_async.commit()
    async with events_db() as events:
        row = await events.get(Order, order_id)
        assert row is not None
        row.contact_id = None
        await events.commit()
    await contacts_service.erase_contact(db_async, contact)
    await db_async.commit()
    assert contact.erased_at is not None

    async with await _desk() as client:
        detail = await client.get(f"{ORG}/orders/{order_id}", headers=_h(shop))
        assert detail.status_code == 200, detail.text
        listed = await client.get(
            f"{ORG}/events/{shop.listing_id}/orders", headers=_h(shop)
        )

    assert detail.json()["buyer_email"] is None
    assert buyer.email not in detail.text + listed.text
