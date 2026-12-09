"""What Bookings tells billing about its app subscriptions (#2873).

Installed by ``register()`` from the Bookings manifest's ``registrations``, so
billing imports no Bookings code (``billing.app_hooks``):

- the plan page is the studio plan page at ``BOOKINGS_APP_URL``
  (``/studio/<slug>/plan``), where Checkout and the Customer Portal return;
- a subscription status change re-evaluates whether the business is paused
  (ADR-0066 item 6); the daily ``evaluate_paused_businesses`` job repairs a miss.
"""

from urllib.parse import quote

from sqlalchemy.ext.asyncio import AsyncSession

from src.billing import app_hooks

from . import paused
from .config import bookings_settings

APP_KEY = "bookings"


def studio_plan_page(organisation_slug: str) -> str | None:
    """The studio plan page, built from server settings only; None when the
    bookings address is unset."""
    base = bookings_settings.APP_URL.rstrip("/")
    if not base:
        return None
    return f"{base}/studio/{quote(organisation_slug, safe='')}/plan"


async def subscription_changed(session: AsyncSession, organisation_id: str) -> None:
    await paused.evaluate_organisation(session, organisation_id)


def register() -> None:
    app_hooks.register_app(
        APP_KEY,
        plan_page=studio_plan_page,
        on_status_change=subscription_changed,
    )
