"""Every module that makes an outbound HTTP request is listed, with why it is safe (#2353).

A new HTTP client in a module not listed here fails this test. Before listing it, decide
whether a user, customer or organisation can influence the URL. If they can, the request
must go through the shared address rule after DNS resolution (``src.utils.safe_url``,
through ``src.webhooks_out.ssrf.check_url`` or ``src.cap.validation.ensure_public_host``),
connect to the checked address (``src.utils.pinned_post`` or ``src.cap.safe_fetch``) and
never follow a redirect. ``tests/test_outbound_ssrf.py`` tests those fetchers.
"""

import re
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "src"

#: Constructing a client or calling a library that sends an HTTP request.
OUTBOUND = re.compile(
    r"httpx\.(?:Async)?Client\(|httpx\.(?:get|post|put|patch|delete|request|stream)\("
    r"|\bwebpush\(|\burlopen\(|\baiohttp\b|\brequests\.(?:get|post|put|request|Session)\("
)

GUARDED = "user or customer URL: safe_url rule after DNS, pinned, no redirects"
CONFIG = "fixed or operator-configured URL; no user input in the host"

INVENTORY: dict[str, str] = {
    # User or customer chosen URLs.
    "webhooks_out/delivery.py": GUARDED,
    "worker/publishers.py": GUARDED,  # CAP webhooks
    "cap/service.py": GUARDED,  # CAP import from URL and registered feeds
    "bookings/external_calendar.py": GUARDED,
    "push/service.py": (
        "browser push endpoint: host must be a listed push service "
        "(push.schemas.endpoint_is_allowed), https only"
    ),
    # Fixed providers or settings only operators set.
    "auth/modern_service.py": CONFIG,  # Google sign-in
    "turnstile.py": CONFIG,  # Cloudflare Turnstile
    "email.py": CONFIG,  # EMAIL_RENDER_URL (the auth web app)
    "operational_metrics.py": CONFIG,  # WORKER_HEARTBEAT_URL
    "payments/providers/stripe.py": CONFIG,
    "payments/providers/wipay.py": CONFIG,
    "content_distribution/meta_graph.py": CONFIG,  # graph.facebook.com
    "flights/providers.py": CONFIG,  # OpenSky
    "models_guidance/providers.py": CONFIG,  # NOAA GFS
    "subscriptions/newsletter.py": CONFIG,  # NEWSLETTER_POSTS_FEED_URL
    "worker/dispatch.py": (
        "shared client handed to job handlers; no handler sends it a user URL "
        "(CAP webhooks build their own pinned client)"
    ),
}


def _outbound_modules() -> set[str]:
    found: set[str] = set()
    for path in SRC.rglob("*.py"):
        text = path.read_text(encoding="utf-8")
        if OUTBOUND.search(text):
            found.add(path.relative_to(SRC).as_posix())
    return found


def test_every_outbound_http_module_is_reviewed() -> None:
    unlisted = sorted(_outbound_modules() - INVENTORY.keys())
    assert not unlisted, (
        "Outbound HTTP in a module not reviewed for request forgery: "
        + ", ".join(unlisted)
        + ". Read this file's docstring, then add it to INVENTORY."
    )


def test_the_inventory_names_no_module_that_stopped_sending() -> None:
    stale = sorted(INVENTORY.keys() - _outbound_modules())
    assert not stale, "Remove from INVENTORY: " + ", ".join(stale)
