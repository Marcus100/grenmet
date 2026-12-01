"""Account deletion clears the plaintext of legacy unsubscribed rows too (#2093).

A row written before the hash columns existed can be unsubscribed and still hold the
address in plaintext. The deletion sweep must hash it and clear the address, without
repeating the unsubscribe transition or moving its consent timestamps. A row that is
already clean is left exactly as it was.
"""

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.subscriptions import service as subscription_service
from src.subscriptions.models import ListSubscription, SubscriptionStatus
from src.utils.datetime import utc_now
from src.utils.email_hash import hash_email


def _address() -> str:
    return f"legacy-{uuid.uuid4().hex[:12]}@example.com"


@pytest.mark.asyncio
async def test_a_legacy_unsubscribed_row_loses_its_plaintext_and_keeps_its_dates(
    db_async: AsyncSession,
) -> None:
    address = _address()
    unsubscribed_at = utc_now() - timedelta(days=30)
    legacy = ListSubscription(
        list_key="legacy-news",
        email=address,
        email_hash=None,
        status=SubscriptionStatus.UNSUBSCRIBED.value,
        requested_at=unsubscribed_at - timedelta(days=5),
        confirmed_at=unsubscribed_at - timedelta(days=4),
        unsubscribed_at=unsubscribed_at,
    )
    db_async.add(legacy)
    await db_async.commit()
    legacy_id = legacy.id
    before_updated = legacy.updated_at

    changed = await subscription_service.erase_for_deleted_account(
        db_async, email=address
    )
    await db_async.commit()

    row = await db_async.scalar(
        select(ListSubscription).where(ListSubscription.id == legacy_id)
    )
    assert row is not None
    assert row.email is None
    assert row.email_hash == hash_email(address)
    assert row.status == SubscriptionStatus.UNSUBSCRIBED.value
    assert row.unsubscribed_at == unsubscribed_at
    assert row.confirmed_at == unsubscribed_at - timedelta(days=4)
    assert row.updated_at == before_updated
    assert changed == 1


@pytest.mark.asyncio
async def test_a_clean_unsubscribed_row_is_not_touched(
    db_async: AsyncSession,
) -> None:
    address = _address()
    unsubscribed_at = utc_now() - timedelta(days=10)
    clean = ListSubscription(
        list_key="clean-news",
        email=None,
        email_hash=hash_email(address),
        status=SubscriptionStatus.UNSUBSCRIBED.value,
        requested_at=unsubscribed_at - timedelta(days=3),
        confirmed_at=unsubscribed_at - timedelta(days=2),
        unsubscribed_at=unsubscribed_at,
    )
    db_async.add(clean)
    await db_async.commit()
    clean_id = clean.id
    before_updated = clean.updated_at

    changed = await subscription_service.erase_for_deleted_account(
        db_async, email=address
    )
    await db_async.commit()

    row = await db_async.scalar(
        select(ListSubscription).where(ListSubscription.id == clean_id)
    )
    assert row is not None
    assert row.email is None
    assert row.email_hash == hash_email(address)
    assert row.status == SubscriptionStatus.UNSUBSCRIBED.value
    assert row.unsubscribed_at == unsubscribed_at
    assert row.updated_at == before_updated
    assert changed == 0
