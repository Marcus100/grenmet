"""Claim past guest bookings by verified email (ADR-0058 decision 1, #2225).

A guest booking leaves a business contact keyed by the exact email hash. The person
claims it from the account app by holding that address as a VERIFIED account email.
Matching is the contact's stored ``email_hash`` against ``hash_email`` of the account's
address and nothing else: never name, phone, the variant hash or the address typed on
a booking. A contact that is linked, erased, unlinked by an email change, left by a
deleted account or tombstoned for an erased account is neither listed nor claimable.

Routers commit; these functions flush. Responses carry no address and no reason for a
refusal, because the reasons are about other people.
"""

import uuid
from collections.abc import Sequence

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit import service as audit_service
from src.auth.email_verification import require_verified_email
from src.auth.models import User
from src.contacts import service as contacts_service
from src.contacts.models import Contact
from src.pagination import PaginationParams
from src.utils.email_hash import hash_email

from .models import Booking, BookingProfile, Customer, Service
from .schemas import (
    BookingClaimable,
    BookingClaimItem,
    BookingClaimOutcome,
    BookingClaimResult,
)

CLAIM_ACTION = "claim_guest_bookings"


_BOOKING_OUTCOME = {
    contacts_service.ClaimOutcome.LINKED: BookingClaimOutcome.CLAIMED,
    contacts_service.ClaimOutcome.ALREADY_LINKED: BookingClaimOutcome.ALREADY_CLAIMED,
    contacts_service.ClaimOutcome.REFUSED: BookingClaimOutcome.NOT_CLAIMABLE,
}


def _offered(email_hash: str) -> list[ColumnElement[bool]]:
    """The contacts a claim may be offered: the caller's address, live, and held by
    no account in any form (``contacts.service._claim_outcome`` decides again under
    lock before anything is linked)."""
    return [
        Contact.email_hash == email_hash,
        Contact.erased_at.is_(None),
        Contact.erased_account_hash.is_(None),
        Contact.user_id.is_(None),
        Contact.former_user_id.is_(None),
        Contact.last_account_hash.is_(None),
    ]


async def list_claimable(
    session: AsyncSession, user: User, *, pagination: PaginationParams
) -> tuple[list[BookingClaimable], int]:
    """The caller's claimable bookings, newest first, one SQL page and the total.

    ``EmailNotVerifiedError`` (403) when the account's email is not verified: an
    unverified address proves nothing."""
    require_verified_email(user, "claim past bookings")
    filters = _offered(hash_email(user.email))
    base = (
        select(Booking)
        .join(
            Customer,
            (Customer.id == Booking.customer_id)
            & (Customer.organisation_id == Booking.organisation_id),
        )
        .join(
            Contact,
            (Contact.id == Customer.contact_id)
            & (Contact.organisation_id == Customer.organisation_id),
        )
        .join(Service, Service.id == Booking.service_id)
        .join(BookingProfile, BookingProfile.organisation_id == Booking.organisation_id)
        .where(*filters)
    )
    total = await session.scalar(
        select(func.count()).select_from(base.with_only_columns(Booking.id).subquery())
    )
    result = await session.execute(
        base.with_only_columns(
            Booking.id,
            Booking.status,
            Booking.starts_at,
            Booking.ends_at,
            Service.name,
            BookingProfile.display_name,
            BookingProfile.public_slug,
        )
        .order_by(Booking.starts_at.desc(), Booking.id)
        .offset(pagination.skip)
        .limit(pagination.limit)
    )
    rows = [
        BookingClaimable(
            id=row[0],
            status=row[1],
            starts_at=row[2],
            ends_at=row[3],
            service_name=row[4],
            business_name=row[5],
            business_slug=row[6],
        )
        for row in result.all()
    ]
    return rows, total or 0


async def claim(
    session: AsyncSession, user: User, booking_ids: Sequence[uuid.UUID]
) -> BookingClaimResult:
    """Link the business contacts behind ``booking_ids`` to the caller's account.

    Each id gets one outcome, in request order. The bookings are only used to find
    their contact: whether the contact is the caller's is decided under the account
    and contact locks by ``contacts.service.claim_by_verified_email``, so a booking of
    someone else's address, an unknown id and a refused contact all answer
    ``not_claimable``. Idempotent: a repeat answers ``already_claimed``. Writes one
    account-side audit row when anything was linked. The caller commits."""
    require_verified_email(user, "claim past bookings")
    unique = list(dict.fromkeys(booking_ids))
    rows = (
        await session.execute(
            select(Booking.id, Customer.contact_id)
            .join(
                Customer,
                (Customer.id == Booking.customer_id)
                & (Customer.organisation_id == Booking.organisation_id),
            )
            .where(Booking.id.in_(unique))
        )
    ).all()
    contact_of = {row[0]: row[1] for row in rows}
    outcomes = await contacts_service.claim_by_verified_email(
        session, user_id=user.id, contact_ids=list(set(contact_of.values()))
    )
    results: list[BookingClaimItem] = []
    claimed_contacts = {
        contact_id
        for contact_id, outcome in outcomes.items()
        if outcome is contacts_service.ClaimOutcome.LINKED
    }
    for booking_id in unique:
        contact_id = contact_of.get(booking_id)
        outcome = (
            outcomes[contact_id]
            if contact_id is not None
            else contacts_service.ClaimOutcome.REFUSED
        )
        results.append(
            BookingClaimItem(booking_id=booking_id, outcome=_BOOKING_OUTCOME[outcome])
        )
    if claimed_contacts:
        await audit_service.record_change(
            session,
            entity_type="account",
            entity_id=str(user.id),
            record_type="booking_claim",
            record_id=str(user.id),
            action=CLAIM_ACTION,
            changes={"businesses_linked": (None, len(claimed_contacts))},
        )
    return BookingClaimResult(
        results=results,
        claimed=sum(
            1 for item in results if item.outcome is BookingClaimOutcome.CLAIMED
        ),
    )
