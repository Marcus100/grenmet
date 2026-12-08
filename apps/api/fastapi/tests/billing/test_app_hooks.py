"""Apps register their plan page and status reaction with billing (#2873)."""

import pytest

from src.billing import app_hooks, app_subscriptions
from src.billing.config import billing_settings
from src.bookings import billing_hooks
from src.bookings.config import bookings_settings

BASE = "https://bookings.example.test"


def test_bookings_installs_its_hooks() -> None:
    # src.database ran every manifest's registrations when the app was imported.
    hooks = app_hooks.hooks_for("bookings")
    assert hooks.plan_page is billing_hooks.studio_plan_page
    assert hooks.on_status_change is billing_hooks.subscription_changed
    assert app_hooks.PORTAL_APP == billing_hooks.APP_KEY


def test_the_plan_page_comes_from_the_app(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(bookings_settings, "APP_URL", f"{BASE}/")

    assert app_subscriptions.checkout_return_urls("a b", "bookings") == (
        f"{BASE}/studio/a%20b/plan?checkout=success",
        f"{BASE}/studio/a%20b/plan?checkout=cancelled",
    )
    assert app_subscriptions.studio_plan_url("a b") == f"{BASE}/studio/a%20b/plan"


def test_an_app_without_hooks_uses_the_global_return_urls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(bookings_settings, "APP_URL", BASE)

    assert app_hooks.hooks_for("no-such-app") == app_hooks.AppHooks()
    assert app_subscriptions.checkout_return_urls("studio", "no-such-app") == (
        str(billing_settings.CHECKOUT_SUCCESS_URL),
        str(billing_settings.CHECKOUT_CANCEL_URL),
    )


def test_an_unset_bookings_address_has_no_plan_page(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(bookings_settings, "APP_URL", "")

    assert app_hooks.plan_page_url("bookings", "studio") is None
    assert app_hooks.plan_page_url("bookings", None) is None
