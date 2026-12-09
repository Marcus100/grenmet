"""Old booking manage links stop working (src/bookings/retention.py; #2873)."""

import uuid
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings import retention
from src.bookings.models import Booking, Customer, Provider, Service
from src.contacts import service as contacts_service
from src.worker import main
from tests.organisations.support import make_org

NOW = datetime.fromisoformat("2026-12-08T04:00:00")


async def _booking(db: AsyncSession, org_id: str, ends_at: datetime) -> Booking:
    service = Service(organisation_id=org_id, name="S", duration_min=60)
    provider = Provider(organisation_id=org_id, name="P")
    contact = await contacts_service.create_without_email(
        db, org_id, name="C", source="test"
    )
    customer = Customer(organisation_id=org_id, contact_id=contact.id)
    db.add_all([service, provider, customer])
    await db.flush()
    booking = Booking(
        organisation_id=org_id,
        provider_id=provider.id,
        service_id=service.id,
        customer_id=customer.id,
        starts_at=ends_at - timedelta(hours=1),
        ends_at=ends_at,
        blocked_from=ends_at - timedelta(hours=1),
        blocked_until=ends_at,
        status="completed",
        currency="XCD",
        manage_token_hash=uuid.uuid4().hex + uuid.uuid4().hex,
        manage_secret_hash=uuid.uuid4().hex + uuid.uuid4().hex,
    )
    db.add(booking)
    await db.flush()
    return booking


async def test_old_manage_links_are_cleared_once(db_async: AsyncSession) -> None:
    org = (await make_org(db_async, f"Tokens {uuid.uuid4().hex[:6]}")).id
    stale = await _booking(db_async, org, NOW - timedelta(days=91))
    recent = await _booking(db_async, org, NOW - timedelta(days=89))
    await db_async.commit()
    stale_id, recent_id = stale.id, recent.id

    assert await retention.clear_old_manage_tokens(session=db_async, now=NOW) >= 1

    db_async.expire_all()
    tokens = {
        row.id: (row.manage_token_hash, row.manage_secret_hash)
        for row in await db_async.execute(
            select(
                Booking.id, Booking.manage_token_hash, Booking.manage_secret_hash
            ).where(Booking.organisation_id == org)
        )
    }
    # Both hashes go: the readable link stops working with the legacy one.
    assert tokens[stale_id] == (None, None)
    assert None not in tokens[recent_id]
    assert await retention.clear_old_manage_tokens(session=db_async, now=NOW) == 0


def test_the_job_runs_daily_from_the_bookings_manifest() -> None:
    from src.bookings.jobs import clear_old_booking_manage_tokens

    assert main.clear_old_booking_manage_tokens is clear_old_booking_manage_tokens
    (schedule,) = [
        c
        for c in main.WorkerSettings.cron_jobs
        if c.coroutine is clear_old_booking_manage_tokens
    ]
    assert (schedule.hour, schedule.minute) == ({3}, {35})
    assert not schedule.run_at_startup
