"""What an app tells billing about its own subscriptions (#2873).

Billing sells per-app subscriptions (ADR-0065) but imports no app: an app with a
plan registers here from its manifest's ``registrations``:

- ``plan_page(organisation_slug)``: the organisation's plan page in that app, built
  from server settings only (None when it cannot be built). Checkout returns there
  with ``checkout=success|cancelled``, and the Customer Portal returns there.
- ``on_status_change(session, organisation_id)``: called after a webhook moves one of
  the app's subscriptions, inside a savepoint. A failure is logged and never fails
  the webhook, so the app needs its own repair job.

An app with nothing registered uses the global Checkout return URLs and gets no
status calls.
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

PlanPage = Callable[[str], str | None]
StatusChanged = Callable[[AsyncSession, str], Awaitable[None]]

#: The app whose admins open the Customer Portal (the billing routes sign in through
#: its session, ``dependencies.require_org_role_session(session_app=...)``).
PORTAL_APP = "bookings"


@dataclass(frozen=True)
class AppHooks:
    plan_page: PlanPage | None = None
    on_status_change: StatusChanged | None = None


_apps: dict[str, AppHooks] = {}


def register_app(
    app_key: str,
    *,
    plan_page: PlanPage | None = None,
    on_status_change: StatusChanged | None = None,
) -> None:
    """Install ``app_key``'s hooks; a second call replaces them."""
    _apps[app_key] = AppHooks(plan_page=plan_page, on_status_change=on_status_change)


def hooks_for(app_key: str) -> AppHooks:
    return _apps.get(app_key, AppHooks())


def plan_page_url(app_key: str, organisation_slug: str | None) -> str | None:
    """The organisation's plan page in ``app_key``, or None."""
    plan_page = hooks_for(app_key).plan_page
    if not organisation_slug or plan_page is None:
        return None
    return plan_page(organisation_slug)
