"""An email change keeps a keyed account hash on the contact for a later erasure (#2297)."""

import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.contacts import service as contacts_service
from src.contacts.schemas import ContactDetailPublic, ContactPublic
from src.utils.email_hash import hash_account_id
from tests.factories import make_user
from tests.organisations.support import make_org


async def _linked(db_async: AsyncSession):
    org = (await make_org(db_async, f"Last {uuid.uuid4().hex[:6]}")).id
    buyer = await make_user(db_async)
    contact = await contacts_service.upsert_contact(
        db_async, org, email=buyer.email, source="bookings"
    )
    contact.user_id = buyer.id
    await db_async.commit()
    return org, buyer, contact


@pytest.mark.asyncio
async def test_an_email_change_unlink_keeps_only_a_keyed_hash(
    db_async: AsyncSession,
) -> None:
    _, buyer, contact = await _linked(db_async)
    await contacts_service.unlink_account(db_async, buyer.id)
    await db_async.commit()
    assert contact.user_id is None
    assert contact.former_user_id is None
    assert contact.last_account_hash == hash_account_id(buyer.id)
    assert str(buyer.id) not in contact.last_account_hash


@pytest.mark.asyncio
async def test_an_account_deletion_unlink_keeps_no_hash(
    db_async: AsyncSession,
) -> None:
    _, buyer, contact = await _linked(db_async)
    await contacts_service.unlink_account(db_async, buyer.id, account_deleted=True)
    await db_async.commit()
    assert contact.last_account_hash is None
    assert contact.former_user_id == buyer.id


@pytest.mark.asyncio
async def test_erasing_after_an_email_change_stores_the_erased_hash(
    db_async: AsyncSession,
) -> None:
    _, buyer, contact = await _linked(db_async)
    await contacts_service.unlink_account(db_async, buyer.id)
    await db_async.commit()
    await contacts_service.erase_contact(db_async, contact)
    await db_async.commit()
    assert contact.erased_account_hash == hash_account_id(buyer.id)
    assert contact.last_account_hash is None


def test_no_response_schema_carries_the_hash() -> None:
    for schema in (ContactPublic, ContactDetailPublic):
        assert "last_account_hash" not in schema.model_fields
        assert "erased_account_hash" not in schema.model_fields


def test_the_audit_trail_excludes_the_hash() -> None:
    from src.audit import registry
    from src.contacts import audit as contact_audit
    from src.contacts.models import Contact

    contact_audit.register()
    tracked = registry.tracked(Contact)
    assert tracked is not None
    assert "last_account_hash" in tracked.exclude
