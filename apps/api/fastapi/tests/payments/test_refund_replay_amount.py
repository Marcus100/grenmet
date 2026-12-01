"""Refs #2207 (CodeRabbit, PR #2067): a replay of a refund key must bind the amount.

When a refund's commit is lost after Stripe created the refund, the idempotency claim
is dropped, so a retry with the same key but another amount runs as a new request.
The refund id comes from the key, so the retry adopts Stripe's copy. That copy must
match what the retry asks for: a different amount is refused with 409 before anything
is recorded or sent, never served as if it were the retry's refund.
"""

import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import User
from src.organisations.models import PlatformOrganisation
from src.payments import schemas, service
from src.payments.exceptions import PaymentsConflictError
from src.payments.models import Refund
from tests.payments.conftest import (
    StripeStub,
    checkout_completed,
    refund_event,
    refund_object,
    signed,
)
from tests.payments.test_payments import API, _org, _stripe_intent

pytestmark = pytest.mark.asyncio

WEBHOOK = f"{API}/public/webhooks/stripe"
PAID = 5000


async def _paid_card_intent(
    client: httpx.AsyncClient, org: PlatformOrganisation, admin: User
) -> str:
    intent_id = await _stripe_intent(client, org, admin)
    body, headers = signed(
        checkout_completed(intent_id, amount=PAID, payment_intent="pi_test_1")
    )
    assert (
        await client.post(WEBHOOK, content=body, headers=headers)
    ).status_code == 200
    return intent_id


async def _refund_rows(db: AsyncSession, intent_id: str) -> list[Refund]:
    return list(
        await db.scalars(
            select(Refund)
            .where(Refund.intent_id == uuid.UUID(intent_id))
            .execution_options(populate_existing=True)
        )
    )


async def _refund(
    db: AsyncSession,
    org_id: str,
    intent_id: str,
    refund_id: uuid.UUID,
    amount: int | None,
) -> schemas.PaymentRefundPublic:
    return await service.refund_intent(
        db,
        organisation_id=org_id,
        intent_id=uuid.UUID(intent_id),
        actor=None,
        payload=schemas.PaymentRefundCreate(amount_minor=amount, reason="Partial"),
        refund_id=refund_id,
    )


async def test_a_retry_with_another_amount_after_a_lost_refund_is_refused(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    stripe_env: StripeStub,
) -> None:
    org, admin = await _org(db_async)
    org_id = org.id
    intent_id = await _paid_card_intent(async_client, org, admin)
    refund_id = uuid.uuid4()

    # The 2500 refund reaches Stripe, the commit is lost and Stripe forgets the key.
    await _refund(db_async, org_id, intent_id, refund_id, amount=2500)
    await db_async.rollback()
    stripe_env.forget_keys()

    # The same key with 1000 must not be served the 2500 refund Stripe holds.
    with pytest.raises(PaymentsConflictError):
        await _refund(db_async, org_id, intent_id, refund_id, amount=1000)
    await db_async.rollback()

    assert stripe_env.refunds_created == 1
    assert len(stripe_env.refund_keys()) == 1, "no second refund may be sent"
    assert await _refund_rows(db_async, intent_id) == []


async def test_a_retry_that_omits_the_amount_is_refused_when_the_copy_differs(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    stripe_env: StripeStub,
) -> None:
    # The original asked for 2500. A retry with no amount means "the whole balance"
    # (5000), which is not the copy Stripe holds.
    org, admin = await _org(db_async)
    org_id = org.id
    intent_id = await _paid_card_intent(async_client, org, admin)
    refund_id = uuid.uuid4()

    await _refund(db_async, org_id, intent_id, refund_id, amount=2500)
    await db_async.rollback()
    stripe_env.forget_keys()

    with pytest.raises(PaymentsConflictError):
        await _refund(db_async, org_id, intent_id, refund_id, amount=None)
    await db_async.rollback()

    assert len(stripe_env.refund_keys()) == 1
    assert await _refund_rows(db_async, intent_id) == []


async def test_a_retry_with_the_same_amount_after_a_lost_refund_gets_the_copy(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    stripe_env: StripeStub,
) -> None:
    org, admin = await _org(db_async)
    org_id = org.id
    intent_id = await _paid_card_intent(async_client, org, admin)
    refund_id = uuid.uuid4()

    await _refund(db_async, org_id, intent_id, refund_id, amount=2500)
    await db_async.rollback()
    stripe_env.forget_keys()

    result = await _refund(db_async, org_id, intent_id, refund_id, amount=2500)
    await db_async.commit()

    assert result.amount_minor == 2500
    assert len(stripe_env.refund_keys()) == 1
    rows = await _refund_rows(db_async, intent_id)
    assert [row.amount_minor for row in rows] == [2500]


async def test_a_retry_with_another_amount_of_a_recorded_refund_is_refused(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    stripe_env: StripeStub,
) -> None:
    # The refund is recorded (its key may have expired): a different amount under the
    # same id is refused, not answered with the recorded 2500 refund.
    org, admin = await _org(db_async)
    org_id = org.id
    intent_id = await _paid_card_intent(async_client, org, admin)
    refund_id = uuid.uuid4()

    await _refund(db_async, org_id, intent_id, refund_id, amount=2500)
    await db_async.commit()

    with pytest.raises(PaymentsConflictError):
        await _refund(db_async, org_id, intent_id, refund_id, amount=1000)
    await db_async.rollback()

    assert len(stripe_env.refund_keys()) == 1
    rows = await _refund_rows(db_async, intent_id)
    assert [row.amount_minor for row in rows] == [2500]


async def _fail_refund(
    client: httpx.AsyncClient, intent_id: str, refund_id: uuid.UUID, provider_ref: str
) -> None:
    body, headers = signed(
        refund_event(
            f"evt_fail_{refund_id}",
            "refund.failed",
            refund_object(
                provider_ref,
                2000 if provider_ref == "re_test_1" else 4000,
                status="failed",
                refund_id=refund_id,
                intent_id=uuid.UUID(intent_id),
            ),
        )
    )
    assert (
        await client.post(WEBHOOK, content=body, headers=headers)
    ).status_code == 200


async def test_a_replay_that_omits_the_amount_keeps_the_amount_resolved_at_first_request(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    stripe_env: StripeStub,
) -> None:
    # 5000 captured. B (1000) is pending; A omits the amount and gets the remaining
    # 4000. B then fails, so the current balance is 1000. A's replay must still get
    # its own 4000 refund (the amount resolved when A was first asked), not 409.
    org, admin = await _org(db_async)
    org_id = org.id
    intent_id = await _paid_card_intent(async_client, org, admin)
    stripe_env.refund_status = "pending"
    b_id, a_id = uuid.uuid4(), uuid.uuid4()

    await _refund(db_async, org_id, intent_id, b_id, amount=1000)
    await db_async.commit()
    first = await _refund(db_async, org_id, intent_id, a_id, amount=None)
    await db_async.commit()
    assert first.amount_minor == 4000

    await _fail_refund(async_client, intent_id, b_id, "re_test_1")

    replay = await _refund(db_async, org_id, intent_id, a_id, amount=None)
    await db_async.commit()

    assert replay.amount_minor == 4000
    assert stripe_env.refunds_created == 2, "the replay must not send a refund"
    assert len(stripe_env.refund_keys()) == 2


async def test_a_lost_omitted_refund_is_adopted_at_its_first_amount_when_the_balance_moved(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    stripe_env: StripeStub,
) -> None:
    # Same scenario, but A's commit is lost after Stripe holds its 4000 copy and
    # Stripe has forgotten the key. The retry must adopt that copy at 4000.
    org, admin = await _org(db_async)
    org_id = org.id
    intent_id = await _paid_card_intent(async_client, org, admin)
    stripe_env.refund_status = "pending"
    b_id, a_id = uuid.uuid4(), uuid.uuid4()

    await _refund(db_async, org_id, intent_id, b_id, amount=1000)
    await db_async.commit()
    await _refund(db_async, org_id, intent_id, a_id, amount=None)
    await db_async.rollback()
    stripe_env.forget_keys()

    await _fail_refund(async_client, intent_id, b_id, "re_test_1")

    replay = await _refund(db_async, org_id, intent_id, a_id, amount=None)
    await db_async.commit()

    assert replay.amount_minor == 4000
    assert stripe_env.refunds_created == 2
    assert len(stripe_env.refund_keys()) == 2, "no second refund may be sent"
    rows = {row.id: row.amount_minor for row in await _refund_rows(db_async, intent_id)}
    assert rows[a_id] == 4000
