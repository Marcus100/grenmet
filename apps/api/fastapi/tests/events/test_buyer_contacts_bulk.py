"""The erased-account lookup takes any number of ids (#2235).

Each id used to become one bind parameter, and asyncpg refuses a statement with more
than 32,767. The lookup now sends one array parameter, so a manifest of any size works.
"""

import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.contacts import service as contacts_service
from src.events import buyer_contacts
from tests.factories import make_user
from tests.organisations.support import make_org


@pytest.mark.asyncio
async def test_an_erased_buyer_is_found_among_forty_thousand_ids(
    db_async: AsyncSession,
) -> None:
    org = (await make_org(db_async, f"Bulk {uuid.uuid4().hex[:6]}")).id
    buyer = await make_user(db_async)
    contact = await contacts_service.upsert_contact(
        db_async, org, email=buyer.email, source="bookings"
    )
    contact.user_id = buyer.id
    await db_async.commit()
    await contacts_service.erase_contact(db_async, contact)
    await db_async.commit()

    ids = [uuid.uuid4() for _ in range(40_000)] + [buyer.id]
    erased = await buyer_contacts.erased_accounts(db_async, org, ids)

    assert erased == {buyer.id}
