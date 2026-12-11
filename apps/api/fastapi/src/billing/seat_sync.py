"""Keep a running Bookings subscription's extra-login quantity right (#2898).

Seats are the business's active staff logins (active memberships of any role, the
front desk included) minus one, never below 0. ``reconcile_bookings_seats`` runs from
the worker job ``sync_bookings_seats`` every 10 minutes, so a login change is on the
Stripe subscription shortly after it commits, and a Stripe failure is simply tried
again on the next run. It compares and writes the quantity, so it is idempotent: a
repeat run, or a run racing another, changes nothing once the quantity is right.

Only live paying subscriptions (``active`` or ``past_due``) with a Stripe subscription
id are touched. A subscription whose extra-login Stripe price id is not configured is
left alone. Proration is Stripe's default (the runbook only says proration is off for
the one-off move of old subscriptions). The database is not held while Stripe answers
(#2596). Logs carry the organisation and subscription ids and counts, never names or
email addresses.
"""

import logging
from dataclasses import dataclass
from typing import Protocol

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations.models import Membership, MembershipStatus

from . import bookings_pricing
from .app_subscriptions import price_key
from .config import billing_settings
from .models import AppSubscription, AppSubscriptionStatus

logger = logging.getLogger(__name__)

APP_KEY = "bookings"
_PAYING = (
    AppSubscriptionStatus.ACTIVE.value,
    AppSubscriptionStatus.PAST_DUE.value,
)


class SeatGateway(Protocol):
    """The one Stripe call the sync needs (``StripeGateway`` provides it)."""

    def sync_extra_login_quantity(
        self, *, stripe_subscription_id: str, price_id: str, quantity: int
    ) -> bool: ...


@dataclass(frozen=True)
class SeatTarget:
    organisation_id: str
    stripe_subscription_id: str
    currency: str
    staff_logins: int


@dataclass(frozen=True)
class SeatSyncResult:
    checked: int = 0
    changed: int = 0
    failed: int = 0


def extra_seats(staff_logins: int) -> int:
    """Billed seats: every login beyond the first, never below 0."""
    return max(staff_logins - 1, 0)


async def seat_targets(session: AsyncSession) -> list[SeatTarget]:
    """Every paying Bookings subscription with its organisation's active logins."""
    logins = (
        select(func.count(Membership.id))
        .where(
            Membership.organisation_id == AppSubscription.organisation_id,
            Membership.status == MembershipStatus.ACTIVE.value,
        )
        .scalar_subquery()
    )
    rows = await session.execute(
        select(
            AppSubscription.organisation_id,
            AppSubscription.stripe_subscription_id,
            AppSubscription.currency,
            logins,
        ).where(
            AppSubscription.app_key == APP_KEY,
            AppSubscription.plan_key == bookings_pricing.PLAN_KEY,
            AppSubscription.status.in_(_PAYING),
            AppSubscription.stripe_subscription_id.is_not(None),
        )
    )
    return [
        SeatTarget(org_id, sub_id, currency, int(count))
        for org_id, sub_id, currency, count in rows.all()
        if sub_id is not None
    ]


async def sync_target(gateway: SeatGateway, target: SeatTarget) -> bool | None:
    """Bring one subscription to its seat count. True when Stripe was changed, False
    when it was already right, None when the extra-login price is not configured.
    A Stripe failure raises ``BillingProviderError``."""
    price_id = billing_settings.STRIPE_PRICES.get(
        price_key(bookings_pricing.EXTRA_LOGIN_PRICE_PLAN_KEY, target.currency)
    )
    if not price_id:
        return None
    return await run_in_threadpool(
        gateway.sync_extra_login_quantity,
        stripe_subscription_id=target.stripe_subscription_id,
        price_id=price_id,
        quantity=extra_seats(target.staff_logins),
    )


async def reconcile_bookings_seats(
    session: AsyncSession, gateway: SeatGateway
) -> SeatSyncResult:
    """Sync every paying Bookings subscription. One failure is logged and does not stop
    the others; the caller treats ``failed > 0`` as a failed run so it is visible."""
    targets = await seat_targets(session)
    await session.rollback()  # no connection held while Stripe answers (#2596)
    changed = failed = 0
    for target in targets:
        try:
            if await sync_target(gateway, target):
                changed += 1
                logger.info(
                    "Bookings seat quantity updated",
                    extra={
                        "organisation_id": target.organisation_id,
                        "target_id": target.stripe_subscription_id,
                        "seats": extra_seats(target.staff_logins),
                    },
                )
        except Exception:
            failed += 1
            logger.exception(
                "Bookings seat sync failed; the next run retries",
                extra={
                    "organisation_id": target.organisation_id,
                    "target_id": target.stripe_subscription_id,
                },
            )
    return SeatSyncResult(checked=len(targets), changed=changed, failed=failed)
