"""Booking mails quote the short reference (issue #1952), such as ``BBB-1001``.

Every booking mail (confirmation, reminder, cancellation, reschedule, deposit) is
built by ``public.build_mail``, so one check covers them all. Only a booking made
before references existed has none, and it keeps the old eight-character id prefix.
"""

import uuid

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings import public
from tests.bookings.test_public_bookings import _book, _slots, _studio


def _id_prefix(booking_id: uuid.UUID) -> str:
    return str(booking_id).replace("-", "")[:8].upper()


async def test_mail_quotes_the_short_reference(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    booked = (await _book(async_client, studio, slots[0])).json()["booking"]
    managed = await public.load_by_id(db_async, uuid.UUID(booked["id"]), studio.org_id)

    mail = public.build_mail(managed)

    assert mail.reference == booked["reference"]
    assert mail.reference != _id_prefix(managed.booking.id)


async def test_older_booking_without_a_reference_keeps_the_id_prefix(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    slots = await _slots(async_client, studio)
    booked = (await _book(async_client, studio, slots[0])).json()["booking"]
    managed = await public.load_by_id(db_async, uuid.UUID(booked["id"]), studio.org_id)
    managed.booking.reference = None

    mail = public.build_mail(managed)

    assert mail.reference == _id_prefix(managed.booking.id)
