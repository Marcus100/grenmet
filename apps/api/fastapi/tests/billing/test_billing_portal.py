"""Manage billing (ADR-0065): the Stripe Customer Portal session and the webhook
fields the portal changes (cancel at period end, cancelled).

The route tests use a fake gateway; the gateway tests replace the Stripe client. No
test reaches Stripe.
"""

# ruff: noqa: F401, F811  (sibling-module pytest fixtures: registered by import, requested by name)

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
import stripe
from sqlalchemy.ext.asyncio import AsyncSession

from src.billing.config import BillingConfig
from src.billing.exceptions import (
    BillingLiveModeRefusedError,
    BillingPortalNotConfiguredError,
    BillingProviderError,
)
from src.billing.gateway import StripeSdkGateway
from src.billing.models import Customer
from src.bookings.config import bookings_settings
from src.organisations.models import MembershipRole
from tests.billing.test_app_subscriptions import (
    API,
    TEST_KEY,
    WEBHOOK,
    FakeAppGateway,
    _event,
    _fresh,
    _org,
    _post_event,
    _price_config,
    _row,
    _subscription,
    fake_gateway,
    plan_seed,
    real_gateway,
)
from tests.factories import make_user
from tests.organisations.support import headers_for, make_org

PORTAL = "/api/v1/billing/org/portal-session"
BOOKINGS_BASE = "https://studio.example.test"
PORTAL_URL = "https://billing.stripe.com/p/session/test_fake_portal"


@pytest.fixture
def studio_address(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(bookings_settings, "APP_URL", BOOKINGS_BASE)


async def _customer(
    db: AsyncSession, organisation_id: str, stripe_customer_id: str | None
) -> None:
    db.add(
        Customer(
            organisation_id=organisation_id,
            billing_email="billing@example.test",
            stripe_customer_id=stripe_customer_id,
        )
    )
    await db.commit()


# --- The route ----------------------------------------------------------------------


@pytest.mark.usefixtures("studio_address")
@pytest.mark.parametrize("role", [MembershipRole.ADMIN, MembershipRole.OWNER])
async def test_admin_and_owner_get_the_portal_for_their_own_customer(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
    role: MembershipRole,
) -> None:
    user, org = await _org(db_async, role)
    await _customer(db_async, org.id, "cus_own_org")

    response = await async_client.post(PORTAL, headers=headers_for(user, org.id))

    assert response.status_code == 201
    assert response.json() == {"url": PORTAL_URL}
    assert fake_gateway.portal_calls == [
        {
            "customer_id": "cus_own_org",
            "return_url": f"{BOOKINGS_BASE}/studio/{org.slug}/plan",
        }
    ]


@pytest.mark.usefixtures("studio_address")
async def test_return_url_and_customer_cannot_come_from_the_request(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
) -> None:
    user, org = await _org(db_async, MembershipRole.ADMIN)
    await _customer(db_async, org.id, "cus_own_org")

    response = await async_client.post(
        PORTAL,
        json={"return_url": "https://evil.example", "customer_id": "cus_other"},
        headers=headers_for(user, org.id),
    )

    assert response.status_code == 201
    assert fake_gateway.portal_calls[0]["customer_id"] == "cus_own_org"
    assert fake_gateway.portal_calls[0]["return_url"].startswith(BOOKINGS_BASE)


@pytest.mark.usefixtures("studio_address")
async def test_member_is_refused_with_403_and_no_portal_is_made(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
) -> None:
    user, org = await _org(db_async, MembershipRole.MEMBER)
    await _customer(db_async, org.id, "cus_own_org")

    response = await async_client.post(PORTAL, headers=headers_for(user, org.id))

    assert response.status_code == 403
    assert fake_gateway.portal_calls == []


@pytest.mark.usefixtures("studio_address")
async def test_outsider_superuser_gets_404_with_no_bypass(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
) -> None:
    _, org = await _org(db_async, MembershipRole.OWNER)
    await _customer(db_async, org.id, "cus_own_org")
    outsider = await make_user(db_async, superuser=True)

    response = await async_client.post(PORTAL, headers=headers_for(outsider, org.id))

    assert response.status_code == 404
    assert fake_gateway.portal_calls == []


@pytest.mark.usefixtures("studio_address")
async def test_another_organisations_id_never_opens_its_portal(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
) -> None:
    user, own_org = await _org(db_async, MembershipRole.ADMIN)
    await _customer(db_async, own_org.id, "cus_own_org")
    other_org = await make_org(db_async, "Someone Else Co", members=())
    await _customer(db_async, other_org.id, "cus_other_org")

    response = await async_client.post(PORTAL, headers=headers_for(user, other_org.id))

    assert response.status_code == 404
    assert fake_gateway.portal_calls == []


@pytest.mark.usefixtures("studio_address")
async def test_no_billing_account_yet_is_409(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
) -> None:
    user, org = await _org(db_async, MembershipRole.ADMIN)

    response = await async_client.post(PORTAL, headers=headers_for(user, org.id))

    assert response.status_code == 409
    assert "Start the plan first" in response.json()["detail"]
    assert fake_gateway.portal_calls == []


@pytest.mark.usefixtures("studio_address")
async def test_customer_without_a_stripe_id_is_409(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
) -> None:
    user, org = await _org(db_async, MembershipRole.ADMIN)
    await _customer(db_async, org.id, None)

    response = await async_client.post(PORTAL, headers=headers_for(user, org.id))

    assert response.status_code == 409
    assert fake_gateway.portal_calls == []


@pytest.mark.usefixtures("studio_address")
async def test_stripe_error_is_a_502_with_a_plain_message(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
) -> None:
    user, org = await _org(db_async, MembershipRole.ADMIN)
    await _customer(db_async, org.id, "cus_own_org")
    fake_gateway.portal_error = BillingProviderError(
        "Stripe billing portal request failed"
    )

    response = await async_client.post(PORTAL, headers=headers_for(user, org.id))

    assert response.status_code == 502
    assert response.json()["detail"] == "Stripe billing portal request failed"


@pytest.mark.usefixtures("studio_address")
async def test_unconfigured_portal_is_a_503_with_a_plain_message(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
) -> None:
    user, org = await _org(db_async, MembershipRole.ADMIN)
    await _customer(db_async, org.id, "cus_own_org")
    fake_gateway.portal_error = BillingPortalNotConfiguredError()

    response = await async_client.post(PORTAL, headers=headers_for(user, org.id))

    assert response.status_code == 503
    assert "not available yet" in response.json()["detail"]


async def test_no_studio_address_is_a_503_and_no_portal_is_made(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    fake_gateway: FakeAppGateway,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(bookings_settings, "APP_URL", "")
    user, org = await _org(db_async, MembershipRole.ADMIN)
    await _customer(db_async, org.id, "cus_own_org")

    response = await async_client.post(PORTAL, headers=headers_for(user, org.id))

    assert response.status_code == 503
    assert fake_gateway.portal_calls == []


# --- The Stripe adapter (the real gateway, Stripe client replaced) ----------------


def _portal_client(
    monkeypatch: pytest.MonkeyPatch, *, error: Exception | None = None
) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    class Sessions:
        def create(
            self, params: dict[str, Any], options: dict[str, Any] | None = None
        ) -> SimpleNamespace:
            calls.append(params)
            if error is not None:
                raise error
            return SimpleNamespace(url=PORTAL_URL)

    def client(*_args: object, **_kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(
            v1=SimpleNamespace(billing_portal=SimpleNamespace(sessions=Sessions()))
        )

    monkeypatch.setattr(stripe, "StripeClient", client)
    return calls


def test_adapter_sends_only_the_customer_and_return_url(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = _portal_client(monkeypatch)
    gateway = StripeSdkGateway(
        BillingConfig(_env_file=None, STRIPE_SECRET_KEY=TEST_KEY)
    )

    url = gateway.create_billing_portal_session(
        customer_id="cus_x", return_url=f"{BOOKINGS_BASE}/studio/a/plan"
    )

    assert url == PORTAL_URL
    assert calls == [
        {"customer": "cus_x", "return_url": f"{BOOKINGS_BASE}/studio/a/plan"}
    ]


def test_adapter_refuses_a_live_key_before_any_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def must_not_build_a_client(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("a live key with live mode off must not reach Stripe")

    monkeypatch.setattr(stripe, "StripeClient", must_not_build_a_client)
    gateway = StripeSdkGateway(
        BillingConfig(_env_file=None, STRIPE_SECRET_KEY="sk_live_portal_refused")
    )

    with pytest.raises(BillingLiveModeRefusedError):
        gateway.create_billing_portal_session(
            customer_id="cus_x", return_url=f"{BOOKINGS_BASE}/studio/a/plan"
        )


def test_adapter_maps_an_unset_portal_configuration_to_503(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _portal_client(
        monkeypatch,
        error=stripe.InvalidRequestError(
            "No configuration provided and your default configuration has not been "
            "created. Create one in the Customer Portal settings.",
            param=None,
        ),
    )
    gateway = StripeSdkGateway(
        BillingConfig(_env_file=None, STRIPE_SECRET_KEY=TEST_KEY)
    )

    with pytest.raises(BillingPortalNotConfiguredError) as caught:
        gateway.create_billing_portal_session(
            customer_id="cus_x", return_url=f"{BOOKINGS_BASE}/studio/a/plan"
        )
    assert caught.value.status_code == 503


def test_adapter_maps_other_stripe_refusals_to_502(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _portal_client(
        monkeypatch,
        error=stripe.InvalidRequestError("No such customer", param="customer"),
    )
    gateway = StripeSdkGateway(
        BillingConfig(_env_file=None, STRIPE_SECRET_KEY=TEST_KEY)
    )

    with pytest.raises(BillingProviderError) as caught:
        gateway.create_billing_portal_session(
            customer_id="cus_x", return_url=f"{BOOKINGS_BASE}/studio/a/plan"
        )
    assert caught.value.status_code == 502


# --- Webhook fields the portal changes ----------------------------------------------


def _period_end(days: int) -> int:
    return int(datetime.now(UTC).timestamp()) + days * 86400


@pytest.mark.usefixtures("plan_seed")
async def test_cancel_at_period_end_update_stores_the_end_date(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    real_gateway: StripeSdkGateway,
) -> None:
    _ = real_gateway
    _, org = await _org(db_async, MembershipRole.ADMIN)
    row_id = await _row(
        db_async, org.id, status="active", stripe_subscription_id="sub_portal_1"
    )
    period_end = _period_end(20)
    created = _period_end(0)
    event = _event(
        "evt_portal_cancel_1",
        "customer.subscription.updated",
        _subscription(
            row_id,
            sub_id="sub_portal_1",
            status="active",
            cancel_at_period_end=True,
            current_period_end=period_end,
        ),
        created=created,
    )

    response = await _post_event(async_client, event)

    assert response.status_code == 200
    row = await _fresh(db_async, row_id)
    assert row.status == "active"
    assert row.cancel_at_period_end is True
    assert row.current_period_end == datetime.fromtimestamp(period_end, UTC).replace(
        tzinfo=None
    )


@pytest.mark.usefixtures("plan_seed")
async def test_period_end_is_read_from_items_on_newer_api_versions(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    real_gateway: StripeSdkGateway,
) -> None:
    _ = real_gateway
    _, org = await _org(db_async, MembershipRole.ADMIN)
    row_id = await _row(
        db_async, org.id, status="active", stripe_subscription_id="sub_portal_items"
    )
    period_end = _period_end(15)
    obj = _subscription(row_id, sub_id="sub_portal_items", status="active")
    obj.pop("current_period_end")
    obj["items"] = {"data": [{"current_period_end": period_end}]}
    obj["cancel_at_period_end"] = True
    event = _event(
        "evt_portal_items_1",
        "customer.subscription.updated",
        obj,
        created=_period_end(0),
    )

    response = await _post_event(async_client, event)

    assert response.status_code == 200
    row = await _fresh(db_async, row_id)
    assert row.current_period_end == datetime.fromtimestamp(period_end, UTC).replace(
        tzinfo=None
    )
    assert row.cancel_at_period_end is True


@pytest.mark.usefixtures("plan_seed")
async def test_reversing_the_cancellation_clears_the_flag(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    real_gateway: StripeSdkGateway,
) -> None:
    _ = real_gateway
    _, org = await _org(db_async, MembershipRole.ADMIN)
    row_id = await _row(
        db_async, org.id, status="active", stripe_subscription_id="sub_portal_undo"
    )
    first = _event(
        "evt_portal_undo_1",
        "customer.subscription.updated",
        _subscription(
            row_id,
            sub_id="sub_portal_undo",
            status="active",
            cancel_at_period_end=True,
            current_period_end=_period_end(20),
        ),
        created=_period_end(0),
    )
    undo = _event(
        "evt_portal_undo_2",
        "customer.subscription.updated",
        _subscription(
            row_id,
            sub_id="sub_portal_undo",
            status="active",
            cancel_at_period_end=False,
            current_period_end=_period_end(20),
        ),
        created=_period_end(1),
    )

    assert (await _post_event(async_client, first)).status_code == 200
    assert (await _post_event(async_client, undo)).status_code == 200

    row = await _fresh(db_async, row_id)
    assert row.status == "active"
    assert row.cancel_at_period_end is False


@pytest.mark.usefixtures("plan_seed")
async def test_deleted_after_a_cancel_at_period_end_is_canceled(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    real_gateway: StripeSdkGateway,
) -> None:
    _ = real_gateway
    _, org = await _org(db_async, MembershipRole.ADMIN)
    row_id = await _row(
        db_async, org.id, status="active", stripe_subscription_id="sub_portal_end"
    )
    updated = _event(
        "evt_portal_end_1",
        "customer.subscription.updated",
        _subscription(
            row_id,
            sub_id="sub_portal_end",
            status="active",
            cancel_at_period_end=True,
            current_period_end=_period_end(5),
        ),
        created=_period_end(0),
    )
    deleted = _event(
        "evt_portal_end_2",
        "customer.subscription.deleted",
        _subscription(row_id, sub_id="sub_portal_end", status="canceled"),
        created=_period_end(5),
    )

    assert (await _post_event(async_client, updated)).status_code == 200
    assert (await _post_event(async_client, deleted)).status_code == 200

    row = await _fresh(db_async, row_id)
    assert row.status == "canceled"
