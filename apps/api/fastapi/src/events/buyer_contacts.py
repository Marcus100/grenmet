"""Event buyers as organisation contacts (ADR-0028, #1986 slices 1 and 2).

A cash buyer has a name or phone and never an email, so each one is a new
contact (``email_hash`` NULL): never matched, never merged, and two of them with
the same name stay two people. No marketing consent is recorded: buying a ticket is not
an opt-in. Bookings does not gate on the contacts product either, so this
creates the contact whatever the organisation holds: erasure must reach it.

Slice 2: a claim by a verified account links the order to the contact for that
account's email (exact hash, ``contacts_service.upsert_contact``), in the claim's
transaction. Still no marketing consent. Unverified accounts get no contact. The
contact is written under ``contacts_service.system_actor``, so its history never
names the buyer, and the order is linked only when the contact ends up linked to
this account.

Backfill (#1986 slice 3): ``backfill_batch`` links every order still holding no
contact, in bounded batches run by the worker. Cash walk-ins as above; online
orders of a verified account through the same rule as slice 2, except that an
erased contact is never revived by an old order (see ``backfill_account_buyer``).
"""

from typing import cast

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from src.auth.email_verification import is_email_verified
from src.auth.models import User
from src.contacts import service as contacts_service

from .models import Listing, Order, Organiser

WALK_IN_SOURCE = "events"
ACCOUNT_BUYER_SOURCE = "events"


def _blank_to_none(value: str | None) -> str | None:
    """A name or phone that is empty or only spaces identifies nobody: no value."""
    stripped = (value or "").strip()
    return stripped or None


def _nonblank(
    column: ColumnElement[str | None] | InstrumentedAttribute[str | None],
) -> ColumnElement[bool]:
    """SQL: the column holds a value after trimming (NULL, '' and spaces do not)."""
    return func.nullif(func.trim(column), "").is_not(None)


async def organisation_for_listing(db: AsyncSession, listing_id: object) -> str | None:
    """The platform organisation behind a listing's organiser; NULL for legacy ones."""
    return await db.scalar(
        select(Organiser.organisation_id)
        .join(Listing, Listing.organiser_id == Organiser.id)
        .where(Listing.id == listing_id)
    )


async def link_walk_in(
    db: AsyncSession, order: Order, organisation_id: str | None
) -> None:
    """Give a new cash order its walk-in contact. Flushes; the caller commits.

    Nothing happens when the organiser has no organisation or the sale recorded
    neither a name nor a phone.
    """
    if organisation_id is None:
        return
    name = _blank_to_none(order.buyer_name)
    phone = _blank_to_none(order.buyer_phone)
    if name is None and phone is None:
        return
    contact = await contacts_service.create_without_email(
        db,
        organisation_id,
        name=name,
        phone=phone,
        source=WALK_IN_SOURCE,
    )
    order.contact_id = contact.id


async def link_account_buyer(
    db: AsyncSession, order: Order, buyer: User, organisation_id: str | None
) -> None:
    """Give a new online order its buyer's contact (#1986 slice 2). Flushes.

    Only for a verified account: its email is the one the account proves, so the
    contact is the same person the account is. No marketing consent is recorded.
    The link itself is contacts' rule (verified email, one account per contact);
    the order is linked only when the contact ends up linked to this account.
    """
    if organisation_id is None or not is_email_verified(buyer):
        return
    # The buyer's own request is not an edit anyone in the business made: the
    # creation row names no actor (the account is never shown to the business).
    with contacts_service.system_actor(db):
        contact = await contacts_service.upsert_contact(
            db,
            organisation_id,
            email=buyer.email,
            source=ACCOUNT_BUYER_SOURCE,
        )
        # Flush here, so an update to an existing contact (a revival, or a filled-in
        # field) is also written with no actor, not at the next autoflush outside.
        await db.flush()
    await contacts_service.link_verified_account(
        db, contact, booking_email=buyer.email, user_id=buyer.id
    )
    # Only a contact this account now holds: a refused link (erased, or linked to
    # another account) leaves the order with no contact rather than someone else's.
    if contact.user_id == buyer.id:
        order.contact_id = contact.id


async def backfill_account_buyer(
    db: AsyncSession, order: Order, buyer: User, organisation_id: str
) -> None:
    """Link an old online order to its buyer's contact (#1986 slice 3). Flushes.

    Unlike a new claim, a backfill never revives an erased contact: an old order
    must not write a forgotten person's details back. An order whose buyer was
    erased is linked to the erased tombstone instead, which holds no details, so
    the order leaves the backlog and a rerun skips it.
    """
    existing = await contacts_service.find_by_email(db, organisation_id, buyer.email)
    if existing is not None and existing.erased_at is not None:
        order.contact_id = existing.id
        await db.flush()
        return
    await link_account_buyer(db, order, buyer, organisation_id)


async def _backfill_walk_ins(db: AsyncSession, *, limit: int) -> int:
    """Link up to ``limit`` unlinked cash walk-ins; returns how many were linked."""
    rows = (
        await db.execute(
            select(Order, Organiser.organisation_id)
            .join(Listing, Listing.id == Order.listing_id)
            .join(Organiser, Organiser.id == Listing.organiser_id)
            .where(
                Order.channel == "outlet",
                Order.contact_id.is_(None),
                Organiser.organisation_id.is_not(None),
                or_(
                    _nonblank(Order.buyer_name),
                    _nonblank(Order.buyer_phone),
                ),
            )
            .order_by(Order.id)
            .limit(limit)
            .with_for_update(of=Order, skip_locked=True)
        )
    ).all()
    for order, organisation_id in rows:
        await link_walk_in(db, order, cast(str, organisation_id))
    return len(rows)


async def _backfill_account_buyers(db: AsyncSession, *, limit: int) -> int:
    """Link up to ``limit`` unlinked online orders of verified accounts."""
    rows = (
        await db.execute(
            select(Order, Organiser.organisation_id, User)
            .join(Listing, Listing.id == Order.listing_id)
            .join(Organiser, Organiser.id == Listing.organiser_id)
            .join(User, User.id == Order.user_id)
            .where(
                Order.channel == "online",
                Order.user_id.is_not(None),
                Order.contact_id.is_(None),
                Organiser.organisation_id.is_not(None),
                User.email_verified_at.is_not(None),
            )
            .order_by(Order.id)
            .limit(limit)
            .with_for_update(of=Order, skip_locked=True)
        )
    ).all()
    linked = 0
    for order, organisation_id, buyer in rows:
        await backfill_account_buyer(db, order, buyer, cast(str, organisation_id))
        if order.contact_id is not None:
            linked += 1
    return linked


async def backfill_batch(db: AsyncSession, *, limit: int) -> int:
    """Link up to ``limit`` orders of each kind; returns how many were linked.

    Idempotent: only orders with no ``contact_id`` are selected, and each order's
    contact and link are written together. The caller commits the batch, so a
    batch that dies before its commit leaves nothing behind and a rerun picks it up.
    Orders that can never be linked (a cash sale with no name or phone, an
    unverified account, a legacy organiser with no organisation) are filtered out
    in SQL, so they never fill a batch. The one refusal left after that is a
    contact already linked to another account, which needs two accounts on one
    verified email; such an order stays unlinked and is retried each run.
    """
    walk_ins = await _backfill_walk_ins(db, limit=limit)
    accounts = await _backfill_account_buyers(db, limit=limit)
    return walk_ins + accounts
