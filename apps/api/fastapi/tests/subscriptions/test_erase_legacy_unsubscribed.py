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


@pytest.mark.asyncio
async def test_a_legacy_row_beside_a_normalised_sibling_clears_plaintext_without_a_hash(
    db_async: AsyncSession,
) -> None:
    """A normalised sibling in the same list already holds the hash (unique on
    ``list_key, email_hash``). The legacy row must not take the same hash, or the
    whole deletion transaction fails. It keeps its dates and loses its plaintext."""
    list_key = f"dup-news-{uuid.uuid4().hex[:8]}"
    local = f"Person{uuid.uuid4().hex[:8]}"
    mixed = f"{local}@Example.com"
    lower = f"{local.lower()}@example.com"
    unsubscribed_at = utc_now() - timedelta(days=30)
    legacy = ListSubscription(
        list_key=list_key,
        email=mixed,
        email_hash=None,
        status=SubscriptionStatus.UNSUBSCRIBED.value,
        requested_at=unsubscribed_at - timedelta(days=5),
        confirmed_at=unsubscribed_at - timedelta(days=4),
        unsubscribed_at=unsubscribed_at,
    )
    sibling = ListSubscription(
        list_key=list_key,
        email=lower,
        email_hash=hash_email(lower),
        status=SubscriptionStatus.CONFIRMED.value,
        requested_at=utc_now() - timedelta(days=3),
        confirmed_at=utc_now() - timedelta(days=2),
    )
    db_async.add_all([legacy, sibling])
    await db_async.commit()
    legacy_id = legacy.id
    sibling_id = sibling.id

    changed = await subscription_service.erase_for_deleted_account(
        db_async, email=mixed
    )
    await db_async.commit()

    kept = await db_async.scalar(
        select(ListSubscription).where(ListSubscription.id == legacy_id)
    )
    assert kept is not None
    assert kept.email is None
    assert kept.email_hash is None
    assert kept.status == SubscriptionStatus.UNSUBSCRIBED.value
    assert kept.unsubscribed_at == unsubscribed_at
    assert kept.confirmed_at == unsubscribed_at - timedelta(days=4)
    done = await db_async.scalar(
        select(ListSubscription).where(ListSubscription.id == sibling_id)
    )
    assert done is not None
    assert done.email is None
    assert done.email_hash == hash_email(lower)
    assert done.status == SubscriptionStatus.UNSUBSCRIBED.value
    leftover = await db_async.scalars(
        select(ListSubscription.id).where(
            ListSubscription.list_key == list_key,
            ListSubscription.email.is_not(None),
        )
    )
    assert list(leftover) == []
    assert changed == 2


@pytest.mark.asyncio
async def test_a_confirmed_legacy_row_beside_a_hashed_sibling_is_unsubscribed_without_a_hash(
    db_async: AsyncSession,
) -> None:
    """A confirmed legacy row (plaintext, no hash) goes through the unsubscribe step.
    A sibling in the same list already holds the hash, so the step must not write it
    again (unique on ``list_key, email_hash``, #2237). The row is unsubscribed, keeps
    no hash and no plaintext, and the deletion succeeds."""
    list_key = f"confirmed-dup-{uuid.uuid4().hex[:8]}"
    local = f"Person{uuid.uuid4().hex[:8]}"
    mixed = f"{local}@Example.com"
    lower = f"{local.lower()}@example.com"
    now = utc_now()
    legacy = ListSubscription(
        list_key=list_key,
        email=mixed,
        email_hash=None,
        status=SubscriptionStatus.CONFIRMED.value,
        requested_at=now - timedelta(days=5),
        confirmed_at=now - timedelta(days=4),
    )
    sibling = ListSubscription(
        list_key=list_key,
        email=None,
        email_hash=hash_email(lower),
        status=SubscriptionStatus.UNSUBSCRIBED.value,
        requested_at=now - timedelta(days=9),
        confirmed_at=now - timedelta(days=8),
        unsubscribed_at=now - timedelta(days=7),
    )
    db_async.add_all([legacy, sibling])
    await db_async.commit()
    legacy_id = legacy.id

    changed = await subscription_service.erase_for_deleted_account(
        db_async, email=mixed
    )
    await db_async.commit()

    row = await db_async.scalar(
        select(ListSubscription).where(ListSubscription.id == legacy_id)
    )
    assert row is not None
    assert row.status == SubscriptionStatus.UNSUBSCRIBED.value
    assert row.email is None
    assert row.email_hash is None
    assert row.unsubscribed_at is not None
    assert changed == 1


@pytest.mark.asyncio
async def test_two_legacy_case_variants_in_one_list_do_not_share_a_hash(
    db_async: AsyncSession,
) -> None:
    """Two plaintext legacy rows in one list, differing only in case, both unsubscribed
    with no hash. The sweep hashes the first; the second must see that hash before it
    commits (the session has autoflush off), or the unique constraint on
    ``list_key, email_hash`` rolls back the whole deletion (review of #2237)."""
    list_key = f"variants-{uuid.uuid4().hex[:8]}"
    local = f"Case{uuid.uuid4().hex[:8]}"
    when = utc_now() - timedelta(days=20)
    first = ListSubscription(
        list_key=list_key,
        email=f"{local}@Example.com",
        email_hash=None,
        status=SubscriptionStatus.UNSUBSCRIBED.value,
        requested_at=when,
        unsubscribed_at=when,
    )
    second = ListSubscription(
        list_key=list_key,
        email=f"{local.lower()}@EXAMPLE.com",
        email_hash=None,
        status=SubscriptionStatus.UNSUBSCRIBED.value,
        requested_at=when,
        unsubscribed_at=when,
    )
    db_async.add_all([first, second])
    await db_async.commit()
    first_id, second_id = first.id, second.id

    changed = await subscription_service.erase_for_deleted_account(
        db_async, email=f"{local}@example.com"
    )
    await db_async.commit()

    rows = (
        await db_async.scalars(
            select(ListSubscription).where(
                ListSubscription.id.in_([first_id, second_id])
            )
        )
    ).all()
    assert len(rows) == 2
    assert all(row.email is None for row in rows)
    assert sorted(row.email_hash is not None for row in rows) == [False, True]
    assert changed == 2


@pytest.mark.asyncio
async def test_a_pending_row_being_deleted_does_not_take_the_hash(
    db_async: AsyncSession,
) -> None:
    """A hashed pending row is deleted by the same sweep, so it no longer holds the
    hash. A confirmed legacy row (plaintext, no hash) on the same list and address
    must keep the consent identifier, not be cleared without one (review of #2237)."""
    list_key = f"pending-dup-{uuid.uuid4().hex[:8]}"
    local = f"Pend{uuid.uuid4().hex[:8]}"
    mixed = f"{local}@Example.com"
    lower = f"{local.lower()}@example.com"
    now = utc_now()
    pending = ListSubscription(
        list_key=list_key,
        email=lower,
        email_hash=hash_email(lower),
        status=SubscriptionStatus.PENDING.value,
        requested_at=now - timedelta(days=1),
    )
    legacy = ListSubscription(
        list_key=list_key,
        email=mixed,
        email_hash=None,
        status=SubscriptionStatus.CONFIRMED.value,
        requested_at=now - timedelta(days=5),
        confirmed_at=now - timedelta(days=4),
    )
    db_async.add_all([pending, legacy])
    await db_async.commit()
    legacy_id = legacy.id

    await subscription_service.erase_for_deleted_account(db_async, email=mixed)
    await db_async.commit()

    row = await db_async.scalar(
        select(ListSubscription).where(ListSubscription.id == legacy_id)
    )
    assert row is not None
    assert row.status == SubscriptionStatus.UNSUBSCRIBED.value
    assert row.email is None
    assert row.email_hash == hash_email(mixed)
