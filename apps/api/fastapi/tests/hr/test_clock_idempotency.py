"""Idempotent phone clock-in (#3309): a retried punch never records twice."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.hr.attendance import clock_router, clock_service
from src.hr.attendance.clock_schemas import ClockRequest
from src.hr.attendance.models import ClockPunch
from tests.hr.test_clock_in import _setup, _site_token, _user, utc

KEY = "outbox-key-0001"


async def _count(db: AsyncSession) -> int:
    return (await db.scalar(select(func.count()).select_from(ClockPunch))) or 0


async def test_same_key_replays_the_original_result_without_a_second_punch(
    db_async: AsyncSession,
) -> None:
    employee = await _setup(db_async)
    token = await _site_token(db_async, employee)
    _, first, *_ = await clock_service.clock(
        session=db_async,
        current_user=employee,
        token=token,
        now=utc(9, 40),
        idempotency_key=KEY,
    )
    before = await _count(db_async)

    # Long after the double-scan window, so only the key can explain the answer.
    again = await clock_service.replay(
        session=db_async,
        user_id=employee.id,
        idempotency_key=KEY,
        now=utc(12, 0),
    )
    assert again is not None
    action, punch, site, *_ = again
    assert (action, punch.id, site.name) == ("ARRIVED", first.id, "Main gate")
    assert await _count(db_async) == before


async def test_router_marks_a_repeat_duplicate_and_does_not_flip_to_departed(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(clock_service, "utc_now", lambda: utc(9, 40))
    employee = await _setup(db_async)
    token = await _site_token(db_async, employee)
    request = ClockRequest(token=token, idempotency_key=KEY)
    first = await clock_router.clock(
        session=db_async, current_user=employee, payload=request
    )
    second = await clock_router.clock(
        session=db_async, current_user=employee, payload=request
    )
    assert first.duplicate is False
    assert second.duplicate is True
    assert second.action == first.action == "ARRIVED"
    assert second.punch.id == first.punch.id
    assert await _count(db_async) == 1


async def test_a_key_is_scoped_to_its_user(db_async: AsyncSession) -> None:
    employee = await _setup(db_async)
    token = await _site_token(db_async, employee)
    await clock_service.clock(
        session=db_async,
        current_user=employee,
        token=token,
        now=utc(9, 40),
        idempotency_key=KEY,
    )
    other = await _user(db_async)
    assert (
        await clock_service.replay(
            session=db_async, user_id=other.id, idempotency_key=KEY, now=utc(9, 41)
        )
        is None
    )


async def test_no_key_behaves_as_before(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    employee = await _setup(db_async)
    token = await _site_token(db_async, employee)
    _, punch, *_ = await clock_service.clock(
        session=db_async, current_user=employee, token=token, now=utc(9, 40)
    )
    monkeypatch.setattr(clock_service, "utc_now", lambda: utc(12, 0))
    assert punch.idempotency_key is None
    assert punch.device_time is None
    assert punch.location_accuracy_m is None
    result = await clock_router.clock(
        session=db_async,
        current_user=employee,
        payload=ClockRequest(token=token),
    )
    assert result.duplicate is False


async def test_device_time_and_accuracy_are_stored_but_never_the_punch_time(
    db_async: AsyncSession,
) -> None:
    employee = await _setup(db_async)
    token = await _site_token(db_async, employee)
    phone_clock = datetime(2026, 7, 6, 5, 0, tzinfo=UTC)
    _, punch, *_ = await clock_service.clock(
        session=db_async,
        current_user=employee,
        token=token,
        now=utc(9, 40),
        idempotency_key=KEY,
        device_time=phone_clock,
        location_accuracy_m=12.5,
    )
    assert punch.punched_at == utc(9, 40)
    assert punch.device_time == datetime(2026, 7, 6, 5, 0)
    assert punch.location_accuracy_m == 12.5


async def test_keys_are_forgotten_after_the_window(db_async: AsyncSession) -> None:
    employee = await _setup(db_async)
    token = await _site_token(db_async, employee)
    _, punch, *_ = await clock_service.clock(
        session=db_async,
        current_user=employee,
        token=token,
        now=utc(9, 40),
        idempotency_key=KEY,
    )
    later = punch.created_at + clock_service.IDEMPOTENCY_WINDOW + timedelta(minutes=1)
    assert (
        await clock_service.replay(
            session=db_async, user_id=employee.id, idempotency_key=KEY, now=later
        )
        is None
    )
    await db_async.refresh(punch)
    assert punch.idempotency_key is None


def test_a_short_or_odd_key_is_refused() -> None:
    for bad in ("short", "has spaces in it", "x" * 101):
        with pytest.raises(ValueError, match="idempotency_key"):
            ClockRequest(token="site-token-01", idempotency_key=bad)
