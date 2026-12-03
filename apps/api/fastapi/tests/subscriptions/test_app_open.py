"""The "now open" mail for a launched app's notify list (#2495).

Covers the rules: confirmed rows only, once only, concurrent claims that never
overlap, suppressed addresses skipped, a working one-click unsubscribe, a dry run
that sends nothing, the list name surviving launch, and the admin route.
"""

import uuid
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src import outbox
from src.database import async_session_factory
from src.email_layout import CARD_TEMPLATE
from src.notifications import dispatch
from src.notifications import service as notification_service
from src.notifications.models import OutboundEmail, SuppressionReason
from src.subscriptions import app_open, app_waitlist, constants, service
from src.subscriptions.config import subscriptions_settings
from src.subscriptions.models import ListSubscription, SubscriptionStatus
from src.utils.datetime import utc_now
from src.utils.email_hash import hash_email

_ADMIN = "/api/v1/subscriptions/admin/app-open"
APP = "hr"
LAUNCHED = app_waitlist.LaunchedApp(
    name="HR and payroll", url="https://hr.example.test"
)


@pytest.fixture(autouse=True)
def _launched(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(app_waitlist.LAUNCHED_APPS, APP, LAUNCHED)
    monkeypatch.setattr(subscriptions_settings, "APP_OPEN_SEND_SPACING_SECONDS", 0.0)


def _address() -> str:
    return f"reader-{uuid.uuid4().hex[:10]}@example.com"


async def _seed(
    db: AsyncSession,
    address: str,
    status: SubscriptionStatus = SubscriptionStatus.CONFIRMED,
    *,
    app_id: str = APP,
) -> ListSubscription:
    now = utc_now()
    row = ListSubscription(
        id=uuid.uuid4(),
        list_key=app_waitlist.list_key(app_id),
        email=None if status == SubscriptionStatus.UNSUBSCRIBED else address,
        email_hash=hash_email(address),
        status=status.value,
        requested_at=now,
        confirmed_at=now if status == SubscriptionStatus.CONFIRMED else None,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    return row


def _message(app_id: str = APP, **payload: Any) -> outbox.OutboxMessage:
    return outbox.OutboxMessage(
        id=uuid.uuid4(),
        organisation_id=None,
        topic=app_open.REQUEST_TOPIC,
        payload={"app_id": app_id, "requested_by": str(uuid.uuid4()), **payload},
        dedupe_key="test",
        attempts=0,
    )


async def _mails(db: AsyncSession, address: str) -> list[OutboundEmail]:
    db.expire_all()
    return list(
        (
            await db.scalars(
                select(OutboundEmail).where(
                    OutboundEmail.to_email == address,
                    OutboundEmail.template == CARD_TEMPLATE,
                )
            )
        ).all()
    )


async def _row(db: AsyncSession, address: str) -> ListSubscription:
    db.expire_all()
    row = await db.scalar(
        select(ListSubscription).where(
            ListSubscription.list_key == app_waitlist.list_key(APP),
            ListSubscription.email_hash == hash_email(address),
        )
    )
    assert row is not None
    return row


async def test_only_confirmed_rows_are_mailed_and_marked(
    db_async: AsyncSession,
) -> None:
    confirmed, pending, unsubscribed = _address(), _address(), _address()
    await _seed(db_async, confirmed)
    await _seed(db_async, pending, SubscriptionStatus.PENDING)
    await _seed(db_async, unsubscribed, SubscriptionStatus.UNSUBSCRIBED)

    await app_open.send_batch(db_async, _message())
    await db_async.commit()

    assert len(await _mails(db_async, confirmed)) == 1
    assert await _mails(db_async, pending) == []
    assert await _mails(db_async, unsubscribed) == []
    assert (await _row(db_async, confirmed)).notified_at is not None
    assert (await _row(db_async, pending)).notified_at is None


async def test_each_address_is_mailed_once_across_runs(db_async: AsyncSession) -> None:
    address = _address()
    await _seed(db_async, address)

    await app_open.send_batch(db_async, _message())
    await app_open.send_batch(db_async, _message())
    await db_async.commit()

    assert len(await _mails(db_async, address)) == 1
    counts = await app_open.counts(db_async, APP)
    assert (counts.to_send, counts.already_sent) == (0, 1)


async def test_a_full_batch_queues_the_next_step_and_the_rest_drain(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(subscriptions_settings, "APP_OPEN_BATCH_SIZE", 2)
    addresses = [_address() for _ in range(3)]
    for address in addresses:
        await _seed(db_async, address)

    await app_open.send_batch(db_async, _message())  # claims 2, queues a step
    await app_open.send_batch(db_async, _message())  # claims the last one
    await db_async.commit()

    for address in addresses:
        assert len(await _mails(db_async, address)) == 1
    steps = await db_async.scalars(
        select(outbox.Outbox).where(outbox.Outbox.topic == app_open.REQUEST_TOPIC)
    )
    assert len(steps.all()) == 1  # only the first step queued a follow-up


async def test_concurrent_claims_never_overlap(db_async: AsyncSession) -> None:
    addresses = [_address() for _ in range(5)]
    for address in addresses:
        await _seed(db_async, address)
    await db_async.commit()

    async with async_session_factory() as holder:
        first = [
            r.id
            for r in (await holder.scalars(app_open._claim_statement(APP, 2))).all()
        ]
        # The holder keeps its row locks until it ends, so another run skips them.
        async with async_session_factory() as other:
            second = [
                r.id
                for r in (await other.scalars(app_open._claim_statement(APP, 10))).all()
            ]
        await holder.rollback()

    assert len(first) == 2
    assert len(second) == 3
    assert set(first).isdisjoint(second)


async def test_suppressed_addresses_are_skipped(db_async: AsyncSession) -> None:
    suppressed, clear = _address(), _address()
    await _seed(db_async, suppressed)
    await _seed(db_async, clear)
    await notification_service.suppress_email(
        session=db_async,
        email=suppressed,
        reason=SuppressionReason.COMPLAINT,
        source_event_id=None,
    )
    await db_async.flush()

    counts = await app_open.counts(db_async, APP)
    assert (counts.to_send, counts.suppressed) == (1, 1)
    await app_open.send_batch(db_async, _message())
    await db_async.commit()

    assert await _mails(db_async, suppressed) == []
    assert (await _row(db_async, suppressed)).notified_at is None
    assert len(await _mails(db_async, clear)) == 1


async def test_the_mail_carries_a_working_one_click_unsubscribe(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    address = _address()
    await _seed(db_async, address)
    await app_open.send_batch(db_async, _message())
    await db_async.commit()

    [mail] = await _mails(db_async, address)
    link = mail.props["unsubscribeLink"]
    assert "subscriptions/unsubscribe?" in link
    headers = dispatch._list_headers(mail)
    assert headers is not None and headers["List-Unsubscribe"] == f"<{link}>"

    token = parse_qs(urlparse(link).query)["token"][0]
    resp = await async_client.post(
        "/api/v1/subscriptions/unsubscribe", params={"token": token}
    )
    assert resp.status_code == 200
    assert (await _row(db_async, address)).status == (
        SubscriptionStatus.UNSUBSCRIBED.value
    )

    # An unsubscribed row stays unsubscribed and is never mailed by a later run.
    await app_open.send_batch(db_async, _message())
    await db_async.commit()
    assert len(await _mails(db_async, address)) == 1


async def test_dry_run_reports_counts_and_sends_nothing(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    address = _address()
    await _seed(db_async, address)
    await db_async.commit()

    resp = await async_client.post(
        f"{_ADMIN}/{APP}",
        json={"dry_run": True},
        headers=superuser_token_headers_async,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["queued"] is False
    assert body["to_send"] == 1
    assert body["dry_run"] is True
    assert await _mails(db_async, address) == []
    assert (await _row(db_async, address)).notified_at is None


async def test_send_request_is_queued_then_mails_once(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    address = _address()
    await _seed(db_async, address)
    await db_async.commit()

    resp = await async_client.post(
        f"{_ADMIN}/{APP}",
        json={"dry_run": False},
        headers=superuser_token_headers_async,
    )
    assert resp.status_code == 200
    assert resp.json()["queued"] is True
    assert await _mails(db_async, address) == []  # the request sends nothing itself

    # The worker's drain runs the queued step (a second request is still safe).
    queued = (
        await db_async.scalars(
            select(outbox.Outbox).where(outbox.Outbox.topic == app_open.REQUEST_TOPIC)
        )
    ).all()
    assert len(queued) == 1
    await app_open.send_batch(
        db_async,
        outbox.OutboxMessage(
            id=queued[0].id,
            organisation_id=None,
            topic=queued[0].topic,
            payload=queued[0].payload,
            dedupe_key=queued[0].dedupe_key,
            attempts=0,
        ),
    )
    await db_async.commit()
    assert len(await _mails(db_async, address)) == 1


async def test_a_coming_soon_app_cannot_be_sent(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    resp = await async_client.post(
        f"{_ADMIN}/automotive",
        json={"dry_run": False},
        headers=superuser_token_headers_async,
    )
    assert resp.status_code == 409


async def test_the_list_name_survives_launch(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Simulate the launch change and a restart: the id leaves the soon list.
    monkeypatch.delitem(app_waitlist.COMING_SOON_APP_NAMES, APP)
    monkeypatch.delitem(constants.MAILING_LISTS, app_waitlist.list_key(APP))
    address = _address()
    await _seed(db_async, address)

    token = service._make_token(
        subscription_id=(await _row(db_async, address)).id,
        purpose=service.UNSUBSCRIBE_PURPOSE,
        ttl=None,
    )
    assert await service.unsubscribe_context(session=db_async, token=token) == (
        LAUNCHED.name
    )
    assert await service.unsubscribe_context(session=db_async, token=token) != (
        app_waitlist.list_key(APP)
    )


def test_a_cap_of_three_is_the_sign_up_limit() -> None:
    # The production limiter (not the per-test fake): three sign-up mails an hour.
    assert service.APP_NOTICE_EMAIL_LIMIT._max == 3  # noqa: SLF001
