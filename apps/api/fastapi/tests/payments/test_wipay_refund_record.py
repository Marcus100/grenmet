"""Record a WiPay refund made in the WiPay dashboard (#1671 item 9).

WiPay has no refund API, so the business refunds in its dashboard and staff record the
refund here: amount in minor units, the WiPay reference, the day it was made and the
reason. The record writes the refund and its ledger row through the payments service,
takes the intent's row lock, and is idempotent per WiPay reference.
"""

import uuid
from datetime import datetime, timedelta

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations import service as organisation_service
from src.organisations.models import MembershipRole
from src.payments import schemas as payment_schemas
from src.payments import service as payments_service
from src.payments.models import LedgerEntry, LedgerKind, ProviderKey, Refund
from src.utils.timezones import GRENADA
from tests.factories import make_user
from tests.organisations.support import headers_for
from tests.payments import wipay_support
from tests.payments.test_wipay import _checkout, _intent_row, _org_with_wipay

org_secret_keys = wipay_support.org_secret_keys
wipay_env = wipay_support.wipay_env

API = "/api/v1/payments"
REFERENCE = "WP-REFUND-1001"


def _path(intent_id: str) -> str:
    return f"{API}/org/intents/{intent_id}/wipay-refunds"


def _grenada_day(offset_days: int = 0) -> str:
    return (datetime.now(GRENADA).date() + timedelta(days=offset_days)).isoformat()


def _body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "amount_minor": 1500,
        "wipay_reference": REFERENCE,
        "refunded_on": _grenada_day(),
        "reason": "Customer cancelled the booking",
    }
    body.update(overrides)
    return body


async def _capture(db: AsyncSession, intent_id: str, amount: int) -> None:
    """A WiPay payment that was captured: its charge row, and the intent succeeded."""
    row = await _intent_row(db, intent_id)
    row.status = "succeeded"
    db.add(
        LedgerEntry(
            organisation_id=row.organisation_id,
            intent_id=row.id,
            kind=LedgerKind.CHARGE.value,
            amount_minor=amount,
            currency=row.currency,
            provider=ProviderKey.WIPAY.value,
            provider_event_id=f"test-charge:{uuid.uuid4().hex}",
        )
    )
    await db.commit()


async def _ledger_rows(db: AsyncSession, reference: str) -> list[LedgerEntry]:
    """The refund ledger rows recorded under a WiPay reference, for any business."""
    rows = await db.scalars(
        select(LedgerEntry)
        .where(
            LedgerEntry.provider == ProviderKey.WIPAY.value,
            LedgerEntry.provider_event_id.like(f"wipay-refund:%:{reference}"),
        )
        .execution_options(populate_existing=True)
    )
    return list(rows)


@pytest.mark.usefixtures("wipay_env")
async def test_records_the_refund_and_its_ledger_row(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org, _admin, headers = await _org_with_wipay(db_async, async_client)
    intent_id, _ = await _checkout(db_async, org)
    await _capture(db_async, intent_id, 5000)

    response = await async_client.post(_path(intent_id), headers=headers, json=_body())

    assert response.status_code == 201, response.text
    refund = response.json()
    assert refund["amount_minor"] == 1500
    assert refund["status"] == "succeeded"
    assert refund["refunded_on"] == _grenada_day()
    rows = await _ledger_rows(db_async, REFERENCE)
    assert len(rows) == 1
    assert rows[0].amount_minor == -1500
    assert rows[0].kind == LedgerKind.REFUND.value
    assert rows[0].reference == REFERENCE
    assert str(rows[0].refund_id) == refund["id"]
    stored = await db_async.get(Refund, uuid.UUID(refund["id"]))
    assert stored is not None
    assert stored.provider_ref == REFERENCE
    assert stored.refunded_on is not None
    assert stored.refunded_on.isoformat() == _grenada_day()


@pytest.mark.usefixtures("wipay_env")
async def test_the_same_reference_is_recorded_once(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org, _admin, headers = await _org_with_wipay(db_async, async_client)
    intent_id, _ = await _checkout(db_async, org)
    await _capture(db_async, intent_id, 5000)

    first = await async_client.post(_path(intent_id), headers=headers, json=_body())
    second = await async_client.post(_path(intent_id), headers=headers, json=_body())

    assert first.status_code == 201
    assert second.status_code == 201
    assert second.json()["id"] == first.json()["id"]
    assert len(await _ledger_rows(db_async, REFERENCE)) == 1


@pytest.mark.usefixtures("wipay_env")
async def test_the_same_reference_with_another_amount_is_refused(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org, _admin, headers = await _org_with_wipay(db_async, async_client)
    intent_id, _ = await _checkout(db_async, org)
    await _capture(db_async, intent_id, 5000)
    await async_client.post(_path(intent_id), headers=headers, json=_body())

    response = await async_client.post(
        _path(intent_id), headers=headers, json=_body(amount_minor=900)
    )

    assert response.status_code == 409
    assert len(await _ledger_rows(db_async, REFERENCE)) == 1


@pytest.mark.usefixtures("wipay_env")
async def test_a_refund_cannot_exceed_what_is_left_of_the_capture(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org, _admin, headers = await _org_with_wipay(db_async, async_client)
    intent_id, _ = await _checkout(db_async, org)
    await _capture(db_async, intent_id, 5000)

    too_much = await async_client.post(
        _path(intent_id), headers=headers, json=_body(amount_minor=5001)
    )
    assert too_much.status_code == 422
    assert await _ledger_rows(db_async, REFERENCE) == []

    first = await async_client.post(
        _path(intent_id), headers=headers, json=_body(amount_minor=3000)
    )
    assert first.status_code == 201
    left = await async_client.post(
        _path(intent_id),
        headers=headers,
        json=_body(amount_minor=2001, wipay_reference="WP-REFUND-1002"),
    )
    assert left.status_code == 422


@pytest.mark.usefixtures("wipay_env")
async def test_a_reference_already_used_on_another_payment_is_refused(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org, _admin, headers = await _org_with_wipay(db_async, async_client)
    first, _ = await _checkout(db_async, org)
    second, _ = await _checkout(db_async, org)
    await _capture(db_async, first, 5000)
    await _capture(db_async, second, 5000)
    recorded = await async_client.post(_path(first), headers=headers, json=_body())
    assert recorded.status_code == 201

    response = await async_client.post(_path(second), headers=headers, json=_body())

    assert response.status_code == 409
    assert len(await _ledger_rows(db_async, REFERENCE)) == 1


@pytest.mark.usefixtures("wipay_env")
async def test_only_a_wipay_payment_takes_a_recorded_refund(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org, _admin, headers = await _org_with_wipay(db_async, async_client)
    manual = await payments_service.create_intent(
        db_async,
        organisation_id=org.id,
        actor=None,
        payload=payment_schemas.PaymentIntentCreate(
            amount_minor=5000,
            provider=ProviderKey.MANUAL,
            source_type="shop.sale",
            source_id="manual-1",
            idempotency_key=uuid.uuid4().hex,
        ),
    )
    await db_async.commit()
    manual_id = str(manual.intent.id)
    await _capture(db_async, manual_id, 5000)

    response = await async_client.post(_path(manual_id), headers=headers, json=_body())

    assert response.status_code == 409
    assert await _ledger_rows(db_async, REFERENCE) == []


@pytest.mark.usefixtures("wipay_env")
async def test_a_future_refund_date_is_refused(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org, _admin, headers = await _org_with_wipay(db_async, async_client)
    intent_id, _ = await _checkout(db_async, org)
    await _capture(db_async, intent_id, 5000)

    response = await async_client.post(
        _path(intent_id), headers=headers, json=_body(refunded_on=_grenada_day(1))
    )

    assert response.status_code == 422
    assert await _ledger_rows(db_async, REFERENCE) == []


@pytest.mark.usefixtures("wipay_env")
@pytest.mark.parametrize("amount", [0, -5])
async def test_a_refund_must_be_a_positive_amount(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    amount: int,
) -> None:
    org, _admin, headers = await _org_with_wipay(db_async, async_client)
    intent_id, _ = await _checkout(db_async, org)
    await _capture(db_async, intent_id, 5000)

    response = await async_client.post(
        _path(intent_id), headers=headers, json=_body(amount_minor=amount)
    )

    assert response.status_code == 422


@pytest.mark.usefixtures("wipay_env")
async def test_another_organisations_payment_is_not_found(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org, _admin, _headers = await _org_with_wipay(db_async, async_client)
    _other, _other_admin, other_headers = await _org_with_wipay(db_async, async_client)
    intent_id, _ = await _checkout(db_async, org)
    await _capture(db_async, intent_id, 5000)

    response = await async_client.post(
        _path(intent_id), headers=other_headers, json=_body()
    )

    assert response.status_code == 404
    assert await _ledger_rows(db_async, REFERENCE) == []


@pytest.mark.usefixtures("wipay_env")
async def test_a_member_without_the_refund_permission_is_refused(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org, _admin, _headers = await _org_with_wipay(db_async, async_client)
    member = await make_user(db_async)
    await organisation_service.add_member(
        db_async,
        organisation_id=org.id,
        user_id=member.id,
        role=MembershipRole.MEMBER,
    )
    await db_async.commit()
    intent_id, _ = await _checkout(db_async, org)
    await _capture(db_async, intent_id, 5000)

    response = await async_client.post(
        _path(intent_id), headers=headers_for(member, org.id), json=_body()
    )

    assert response.status_code == 403
    assert await _ledger_rows(db_async, REFERENCE) == []


@pytest.mark.usefixtures("wipay_env")
async def test_two_businesses_may_use_the_same_wipay_reference(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    org_a, _admin_a, headers_a = await _org_with_wipay(db_async, async_client)
    org_b, _admin_b, headers_b = await _org_with_wipay(db_async, async_client)
    intent_a, _ = await _checkout(db_async, org_a)
    intent_b, _ = await _checkout(db_async, org_b)
    await _capture(db_async, intent_a, 5000)
    await _capture(db_async, intent_b, 5000)

    first = await async_client.post(_path(intent_a), headers=headers_a, json=_body())
    second = await async_client.post(_path(intent_b), headers=headers_b, json=_body())

    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    assert first.json()["id"] != second.json()["id"]
    assert len(await _ledger_rows(db_async, REFERENCE)) == 2
