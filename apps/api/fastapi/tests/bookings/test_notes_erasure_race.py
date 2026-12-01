"""A notes save and an erase of the same person cannot undo each other (#2071).

The save checks that the contact is live, then writes the notes. An erase that
commits between the check and the write must not be undone by that write: the save
locks the contact row, so the erase waits for the save and clears what it wrote. The
test pauses the save between its check and its write, starts the erase on a second
connection, and checks that the erased person keeps no notes afterwards.
"""

import asyncio
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings import customers
from src.bookings.models import Customer, CustomerNoteVersion
from src.contacts import service as contacts_service
from src.contacts.models import Contact
from src.database import async_session_factory
from tests.bookings.test_customer_notes import _customer
from tests.bookings.test_public_bookings import _studio
from tests.factories import make_user


@pytest.mark.asyncio
async def test_an_erase_racing_a_notes_save_keeps_the_person_without_notes(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client)
    customer_id = await _customer(async_client, studio)
    customer_uuid = uuid.UUID(customer_id)
    contact_id = await db_async.scalar(
        select(Customer.contact_id).where(Customer.id == customer_uuid)
    )
    assert contact_id is not None
    actor = await make_user(db_async)
    await db_async.commit()

    erase_task: asyncio.Task[None] | None = None

    async def erase_on_another_connection() -> None:
        async with async_session_factory() as other:
            row = await other.get(Contact, contact_id)
            assert row is not None
            await contacts_service.erase_contact(other, row)
            await other.commit()

    real_scalar = db_async.scalar

    async def scalar_then_race(statement: Any, *args: Any, **kwargs: Any) -> Any:
        # The save's live check: it has read the contact and is about to write.
        nonlocal erase_task
        result = await real_scalar(statement, *args, **kwargs)
        if erase_task is None and "erased_at" in str(statement):
            erase_task = asyncio.create_task(erase_on_another_connection())
            await asyncio.sleep(0.5)
        return result

    monkeypatch.setattr(db_async, "scalar", scalar_then_race)
    await customers.set_notes(
        db_async, studio.org_id, customer_uuid, "Latex", actor_id=actor.id
    )
    monkeypatch.undo()
    await db_async.commit()
    assert erase_task is not None
    await erase_task

    async with async_session_factory() as check:
        customer = await check.get(Customer, customer_uuid)
        assert customer is not None
        assert customer.staff_notes is None
        versions = await check.scalar(
            select(func.count())
            .select_from(CustomerNoteVersion)
            .where(CustomerNoteVersion.customer_id == customer_uuid)
        )
        assert versions == 0
        contact = await check.get(Contact, contact_id)
        assert contact is not None and contact.erased_at is not None
