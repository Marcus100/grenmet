"""WiPay settings in the deploy compose file (#1671 item 7).

- The API's WiPay return address is its own public URL, so a checkout never answers
  503 because ``PAYMENTS_WIPAY_RESPONSE_URL`` is unset (the route must exist).
- The compose defaults for the other WiPay settings are the app's own defaults, so a
  deploy with no GitHub variables behaves like the app run with no environment.
- The worker gets no WiPay settings: it never starts a checkout or calls WiPay.
"""

import re
from pathlib import Path

from src.payments.config import PaymentsConfig
from src.payments.router import router as payments_router

ROOT = Path(__file__).resolve().parents[5]
COMPOSE = ROOT / "infra" / "docker" / "docker-compose.deploy.yml"
RETURN_PATH = "/public/returns/wipay"


def _service(name: str) -> str:
    """One top-level service's block of the deploy compose file, as text (the file is
    written with two-space service keys, read without a YAML library)."""
    text = COMPOSE.read_text()
    match = re.search(
        rf"^  {re.escape(name)}:\n(.*?)(?=^  [a-z0-9-]+:\n|\Z)", text, re.M | re.S
    )
    assert match, f"no service {name!r} in {COMPOSE.name}"
    return match.group(1)


def _environment_value(block: str, key: str) -> str:
    match = re.search(rf"^      {re.escape(key)}: *(\S+)", block, re.M)
    assert match, f"{key} is not passed to the service"
    return match.group(1)


def test_api_return_address_is_the_api_public_url_and_routed() -> None:
    api = _service("api")
    value = _environment_value(api, "PAYMENTS_WIPAY_RESPONSE_URL")
    # Same host the API_BASE_URL setting uses, so the return reaches the API router.
    assert value == ("https://api.${BASE_DOMAIN}/api/v1/payments/public/returns/wipay")
    paths = {route.path for route in payments_router.routes}
    assert f"/payments{RETURN_PATH}" in paths, (
        "the WiPay return route moved; update the compose URL"
    )


def test_compose_defaults_equal_the_app_defaults() -> None:
    api = _service("api")
    fields = PaymentsConfig.model_fields
    for key, app_key in [
        ("PAYMENTS_WIPAY_FEE_STRUCTURE", "WIPAY_FEE_STRUCTURE"),
        ("PAYMENTS_WIPAY_METHOD", "WIPAY_METHOD"),
        ("PAYMENTS_WIPAY_COUNTRY_CODE", "WIPAY_COUNTRY_CODE"),
        ("PAYMENTS_WIPAY_ORIGIN", "WIPAY_ORIGIN"),
    ]:
        match = re.search(rf"^      {key}: \$\{{{key}:-([^}}]+)\}}$", api, re.M)
        assert match, f"{key} needs a default in compose"
        assert match.group(1) == fields[app_key].default


def test_worker_gets_no_wipay_settings() -> None:
    worker = _service("worker")
    assert "PAYMENTS_WIPAY_" not in worker
