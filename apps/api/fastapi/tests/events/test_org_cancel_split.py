"""Cancelling an order or an event has its own key, split from refunds and
listings (#3424). Organisation keys: no migration, bundles carry both."""

from types import MappingProxyType

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations import role_bundles
from tests.events.support import SessionFactory
from tests.events.test_org_orders import ORG, _desk, _pending, _shop_with_events
from tests.events.test_org_permissions import _member
from tests.organisations.support import headers_for


def _bundles(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        role_bundles,
        "ROLE_BUNDLES",
        MappingProxyType(
            {
                **role_bundles.ROLE_BUNDLES,
                "test-old-only": frozenset(
                    {"events.refunds.issue", "events.listings.manage"}
                ),
                "test-order-cancel-only": frozenset({"events.orders.cancel"}),
                "test-event-cancel-only": frozenset({"events.listings.cancel"}),
            }
        ),
    )


@pytest.mark.asyncio
async def test_order_cancel_needs_its_own_key(
    db_async: AsyncSession,
    events_db: SessionFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _bundles(monkeypatch)
    shop = await _shop_with_events(db_async, events_db, allocation=10)
    order_id = (await _pending(db_async, shop))[0]
    old = await _member(db_async, shop, "test-old-only")
    other = await _member(db_async, shop, "test-event-cancel-only")
    right = await _member(db_async, shop, "test-order-cancel-only")
    async with await _desk() as client:
        for user in (old, other):
            refused = await client.post(
                f"{ORG}/orders/{order_id}/cancel",
                headers=headers_for(user, shop.organisation_id),
                json={"refund": "none"},
            )
            assert refused.status_code == 403, refused.text
        allowed = await client.post(
            f"{ORG}/orders/{order_id}/cancel",
            headers=headers_for(right, shop.organisation_id),
            json={"refund": "none"},
        )
        assert allowed.status_code == 200, allowed.text


@pytest.mark.asyncio
async def test_event_cancel_needs_its_own_key(
    db_async: AsyncSession,
    events_db: SessionFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _bundles(monkeypatch)
    shop = await _shop_with_events(db_async, events_db, allocation=10)
    old = await _member(db_async, shop, "test-old-only")
    other = await _member(db_async, shop, "test-order-cancel-only")
    right = await _member(db_async, shop, "test-event-cancel-only")
    body = {"confirm": True, "refund": "none"}
    url = f"{ORG}/events/{shop.listing_id}/cancel"
    async with await _desk() as client:
        for user in (old, other):
            refused = await client.post(
                url, headers=headers_for(user, shop.organisation_id), json=body
            )
            assert refused.status_code == 403, refused.text
        allowed = await client.post(
            url, headers=headers_for(right, shop.organisation_id), json=body
        )
        assert allowed.status_code == 200, allowed.text


def test_default_bundles_keep_every_holder_of_the_old_keys() -> None:
    bundles = role_bundles.ROLE_BUNDLES
    holders = [k for k, v in bundles.items() if "events.listings.manage" in v]
    assert holders == ["events-manager"]
    assert all("events.listings.cancel" in bundles[k] for k in holders)
    holders = [k for k, v in bundles.items() if "events.refunds.issue" in v]
    assert holders == ["events-refunds"]
    assert all("events.orders.cancel" in bundles[k] for k in holders)
