"""Erasure keeps a keyed hash of the linked account id, never the raw id (#2235).

The hash lets an organiser read still hide an erased buyer whose account later changes
its email. It must be keyed, so a database copy alone cannot be matched to accounts.
"""

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.contacts import service as contacts_service
from src.contacts.models import Contact
from src.utils.email_hash import hash_account_id
from tests.factories import make_user
from tests.organisations.support import make_org


def test_the_account_hash_is_keyed_and_not_the_raw_id() -> None:
    account = uuid.uuid4()
    digest = hash_account_id(account, pepper="pepper-one")
    assert digest != str(account)
    assert len(digest) == 64
    assert digest == hash_account_id(str(account), pepper="pepper-one")
    assert digest != hash_account_id(account, pepper="pepper-two")


@pytest.mark.asyncio
async def test_erasing_a_linked_contact_stores_only_the_keyed_account_hash(
    db_async: AsyncSession,
) -> None:
    org = (await make_org(db_async, f"Hash {uuid.uuid4().hex[:6]}")).id
    buyer = await make_user(db_async)
    contact = await contacts_service.upsert_contact(
        db_async, org, email=buyer.email, source="bookings"
    )
    contact.user_id = buyer.id
    await db_async.commit()
    contact_id = contact.id

    await contacts_service.erase_contact(db_async, contact)
    await db_async.commit()

    row = await db_async.scalar(select(Contact).where(Contact.id == contact_id))
    assert row is not None
    assert row.user_id is None
    assert row.erased_account_hash == hash_account_id(buyer.id)
    assert str(buyer.id) not in (row.erased_account_hash or "")


def test_the_audit_trail_never_records_the_account_hash() -> None:
    """The hash is the one identifier that links an erased contact to an account, so
    the change history must never copy it (same rule as ``user_id``, #2235)."""
    from src.audit import registry
    from src.contacts import audit as contact_audit

    contact_audit.register()
    tracked = registry.tracked(Contact)
    assert tracked is not None
    assert "erased_account_hash" in tracked.exclude
    assert "user_id" in tracked.exclude


@pytest.mark.asyncio
async def test_re_erasing_a_revived_contact_keeps_the_account_hash(
    db_async: AsyncSession,
) -> None:
    """A revived contact is live, and only erased contacts hide anything, so the hash
    may stay. Re-erasing it with no current account link must keep the hash, or the
    erased account's orders show again (#2235)."""
    org = (await make_org(db_async, f"Revive {uuid.uuid4().hex[:6]}")).id
    buyer = await make_user(db_async)
    contact = await contacts_service.upsert_contact(
        db_async, org, email=buyer.email, source="bookings"
    )
    contact.user_id = buyer.id
    await db_async.commit()
    await contacts_service.erase_contact(db_async, contact)
    await db_async.commit()
    assert contact.erased_account_hash == hash_account_id(buyer.id)

    revived = await contacts_service.upsert_contact(
        db_async, org, email=buyer.email, source="bookings"
    )
    await db_async.commit()
    assert revived.id == contact.id
    assert revived.erased_at is None

    await contacts_service.erase_contact(db_async, revived)
    await db_async.commit()
    assert revived.erased_account_hash == hash_account_id(buyer.id)
