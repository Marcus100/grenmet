"""An erase that waited on a merge's lock finds its contact deleted: 404, not 500 (#2296)."""

import asyncio
import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.contacts import service as contacts_service
from src.contacts.exceptions import ContactNotFoundError
from src.contacts.models import Contact
from src.database import async_session_factory
from tests.factories import make_user
from tests.organisations.support import make_org


@pytest.mark.asyncio
async def test_an_erase_waiting_on_a_merge_that_deletes_the_contact_is_not_found(
    db_async: AsyncSession,
) -> None:
    org = (await make_org(db_async, f"Race {uuid.uuid4().hex[:6]}")).id
    actor = await make_user(db_async)
    keep = await contacts_service.upsert_contact(
        db_async, org, email=f"keep-{uuid.uuid4().hex[:8]}@example.com", source="x"
    )
    drop = await contacts_service.upsert_contact(
        db_async, org, email=f"drop-{uuid.uuid4().hex[:8]}@example.com", source="x"
    )
    await db_async.commit()
    keep_id, drop_id = keep.id, drop.id

    async with async_session_factory() as eraser, async_session_factory() as merger:
        # The erase request has loaded the contact before the merge starts.
        loaded = await eraser.get(Contact, drop_id)
        assert loaded is not None
        await contacts_service.merge_contacts(
            merger, actor, keep_id, drop_id, organisation_id=org
        )
        # The merge holds the contact's lock and has deleted it; the erase waits.
        erase = asyncio.create_task(contacts_service.erase_contact(eraser, loaded))
        done, _ = await asyncio.wait({erase}, timeout=1)
        assert not done, "the erase must wait for the merge's lock"
        await merger.commit()
        with pytest.raises(ContactNotFoundError):
            await asyncio.wait_for(erase, timeout=10)
