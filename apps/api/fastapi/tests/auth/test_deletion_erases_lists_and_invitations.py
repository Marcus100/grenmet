"""Account deletion ends mailing-list subscriptions and open invitations (#1629).

Owner decision, 29 Nov 2026: newsletter subscriptions and pending invitations
addressed to a deleted account are erased with it. A confirmed subscription keeps
only its keyed hash (the consent record); a pending one, an open organisation
invitation and an open superuser invitation are deleted. Accepted or revoked
invitations are membership history and stay.
"""

import hashlib
import uuid
from datetime import timedelta

from sqlalchemy import String, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit.models import AuditEntry
from src.auth import service
from src.auth.models import SuperuserInvitation
from src.organisations.models import Invitation
from src.subscriptions.models import ListSubscription, SubscriptionStatus
from src.utils.datetime import utc_now
from src.utils.email_hash import hash_email
from tests.factories import make_user
from tests.organisations.support import make_org


def _address() -> str:
    return f"listed-{uuid.uuid4().hex[:12]}@example.com"


def _hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def _subscription(address: str, list_key: str, status: str) -> ListSubscription:
    now = utc_now()
    return ListSubscription(
        list_key=list_key,
        email=address,
        email_hash=hash_email(address),
        status=status,
        requested_at=now,
        confirmed_at=now if status == SubscriptionStatus.CONFIRMED.value else None,
    )


def _invitation(org_id: str, address: str, **ends: object) -> Invitation:
    ends.setdefault("expires_at", utc_now() + timedelta(days=7))
    return Invitation(
        id=f"inv_{uuid.uuid4().hex[:16]}",
        organisation_id=org_id,
        email=address,
        role="member",
        token_hash=_hash(uuid.uuid4().hex),
        **ends,
    )


async def test_deletion_erases_subscriptions_and_open_invitations(
    db_async: AsyncSession,
) -> None:
    address = _address()
    other = _address()
    user = await make_user(db_async, email=address)
    org = await make_org(db_async, f"Erase {uuid.uuid4().hex[:6]}")
    now = utc_now()
    db_async.add_all(
        [
            _subscription(address, "newsletter", SubscriptionStatus.CONFIRMED.value),
            _subscription(address, "cap-alerts", SubscriptionStatus.PENDING.value),
            _subscription(other, "newsletter", SubscriptionStatus.CONFIRMED.value),
            _invitation(org.id, address),
            _invitation(org.id, address, expires_at=now - timedelta(days=1)),
            _invitation(org.id, address, accepted_at=now),
            _invitation(org.id, address, revoked_at=now),
            _invitation(org.id, other),
            SuperuserInvitation(
                email=address,
                token_hash=_hash(uuid.uuid4().hex),
                reason="Test",
                expires_at=now + timedelta(days=2),
            ),
        ]
    )
    await db_async.commit()

    await service.delete_user(session=db_async, user=user)

    subs = (
        await db_async.scalars(
            select(ListSubscription).where(
                ListSubscription.email_hash == hash_email(address)
            )
        )
    ).all()
    # The pending row is gone; the confirmed one is unsubscribed with no address.
    assert [(row.list_key, row.status, row.email) for row in subs] == [
        ("newsletter", SubscriptionStatus.UNSUBSCRIBED.value, None)
    ]
    kept = (
        await db_async.scalars(
            select(Invitation.accepted_at.is_not(None)).where(
                Invitation.email == address
            )
        )
    ).all()
    # Only the accepted and the revoked invitation are left.
    assert sorted(kept) == [False, True]
    assert (
        await db_async.scalar(
            select(func.count())
            .select_from(SuperuserInvitation)
            .where(SuperuserInvitation.email == address)
        )
        == 0
    )
    # Someone else's rows are untouched.
    assert await db_async.scalar(
        select(ListSubscription.status).where(
            ListSubscription.email_hash == hash_email(other)
        )
    ) == (SubscriptionStatus.CONFIRMED.value)
    assert await db_async.scalar(
        select(func.count()).select_from(Invitation).where(Invitation.email == other)
    )


async def test_erasing_invitations_writes_no_address_to_the_audit_log(
    db_async: AsyncSession,
) -> None:
    address = _address()
    user = await make_user(db_async, email=address)
    org = await make_org(db_async, f"Audit {uuid.uuid4().hex[:6]}")
    invitation = _invitation(org.id, address)
    db_async.add_all(
        [
            invitation,
            SuperuserInvitation(
                email=address,
                token_hash=_hash(uuid.uuid4().hex),
                reason="Test",
                expires_at=utc_now() + timedelta(days=2),
            ),
        ]
    )
    await db_async.commit()
    before = await db_async.scalar(
        select(func.count())
        .select_from(AuditEntry)
        .where(cast(AuditEntry.changes, String).contains(address))
    )

    await service.delete_user(session=db_async, user=user)

    after = await db_async.scalar(
        select(func.count())
        .select_from(AuditEntry)
        .where(cast(AuditEntry.changes, String).contains(address))
    )
    # The deletion adds no audit copy of the address (an ORM delete would snapshot it).
    assert after == before
    assert await db_async.get(Invitation, invitation.id) is None


async def test_legacy_rows_with_other_casing_are_erased_too(
    db_async: AsyncSession,
) -> None:
    """Rows written before the hash and normalisation existed still match."""
    address = _address()
    user = await make_user(db_async, email=address)
    org = await make_org(db_async, f"Legacy {uuid.uuid4().hex[:6]}")
    legacy = _subscription(f" {address.upper()} ", "newsletter", "confirmed")
    legacy.email_hash = None
    db_async.add_all([legacy, _invitation(org.id, address.upper())])
    await db_async.commit()
    legacy_id = legacy.id

    await service.delete_user(session=db_async, user=user)

    row = await db_async.get(ListSubscription, legacy_id)
    assert row is not None
    assert row.status == SubscriptionStatus.UNSUBSCRIBED.value
    assert row.email is None
    assert row.email_hash == hash_email(address)
    assert not await db_async.scalar(
        select(func.count())
        .select_from(Invitation)
        .where(func.lower(Invitation.email) == address)
    )
