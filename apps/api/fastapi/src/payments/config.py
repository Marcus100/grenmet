import re
from collections.abc import Iterable
from typing import Literal
from urllib.parse import urlsplit

from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_LABEL = re.compile(r"[a-z0-9-]{1,63}")
_HAS_LETTER = re.compile(r"[a-z]")
_MAX_HOSTNAME = 253


def is_plain_hostname(name: str) -> bool:
    """A DNS name of at least two labels, each 1 to 63 of ``a-z 0-9 -``, the last with a
    letter (so no IP address), at most 253 in all. Checked label by label, with no
    nested repetition, so the time it takes grows with the length of the name (a long
    run of hyphens is not a slow match)."""
    if not name or len(name) > _MAX_HOSTNAME:
        return False
    labels = name.split(".")
    if len(labels) < 2 or not all(_LABEL.fullmatch(label) for label in labels):
        return False
    # The top-level label names a registry, so it has a letter: an all-digit name is an
    # IPv4 address or a number a resolver reads as one (``127.1``, ``2130706433``).
    return _HAS_LETTER.search(labels[-1]) is not None


class PaymentsConfig(BaseSettings):
    """Payments settings loaded from PAYMENTS_* environment variables.

    The Stripe adapter is disabled while ``STRIPE_SECRET_KEY`` is unset, and it
    is TEST MODE ONLY (ADR-0027): a key that does not start with ``sk_test_`` is
    refused at use, so a live card rail cannot be switched on by configuration.
    """

    model_config = SettingsConfigDict(
        env_prefix="PAYMENTS_",
        env_file=".env.local",
        env_ignore_empty=True,
        extra="ignore",
    )

    STRIPE_SECRET_KEY: SecretStr | None = None
    STRIPE_WEBHOOK_SECRET: SecretStr | None = None
    #: Where Stripe Checkout sends the customer afterwards (HTTPS pages of ours).
    STRIPE_SUCCESS_URL: str | None = None
    STRIPE_CANCEL_URL: str | None = None
    STRIPE_API_BASE: str = "https://api.stripe.com"
    #: How old a signed webhook may be before it is refused as a replay.
    WEBHOOK_TOLERANCE_SECONDS: int = 300
    REQUEST_TIMEOUT_SECONDS: float = 10.0
    #: The daily refund reconciliation job (#869) checks captured provider payments
    #: created in this many days, at most ``REFUND_RECONCILE_BATCH`` per run.
    REFUND_RECONCILE_WINDOW_DAYS: int = 180
    REFUND_RECONCILE_BATCH: int = 200
    #: The run stops cleanly after this long, before the worker's 300 s job timeout.
    REFUND_RECONCILE_BUDGET_SECONDS: float = 240.0
    #: A payment's listing stops paging (incomplete, totals not compared) once less
    #: than this much of the run's budget is left.
    REFUND_RECONCILE_PAGE_MARGIN_SECONDS: float = 20.0

    # --- WiPay (Grenada; ADR-0027 amendment, 21 Nov 2026) ---------------------------
    #: The HTTPS address WiPay sends the customer back to (the public return route).
    #: Unset = WiPay checkouts are refused (503), never started without a return path.
    WIPAY_RESPONSE_URL: str | None = None
    #: Who pays WiPay's fee: ``merchant_absorb`` keeps the deposit the customer sees.
    WIPAY_FEE_STRUCTURE: Literal["customer_pay", "merchant_absorb", "split"] = (
        "merchant_absorb"
    )
    WIPAY_METHOD: Literal["credit_card_co", "3co_simple"] = "credit_card_co"
    #: The WiPay processing platform (Grenada). CARICOM platforms come later.
    WIPAY_COUNTRY_CODE: str = "GD"
    #: The ``origin`` label WiPay echoes back (letters, digits, hyphens, underscores).
    WIPAY_ORIGIN: str = "BarrelsBookings"

    # --- Barrels platform fee (owner decision 21 Nov 2026) --------------------------
    #: Off. No Barrels fee is charged on Grenada payments until the legal reading of
    #: the Payment System and Services Act 2025 is in. Turning it on is refused here:
    #: nothing implements it yet, so it cannot be switched on by configuration.
    GRENADA_PLATFORM_FEE_ENABLED: bool = False

    # --- Business payment links (#1671 item 1) ----------------------------------------
    #: Comma-separated hosts a business's own deposit payment link may use: each one
    #: exactly, or any subdomain of it (``host_is_listed``). Refused otherwise.
    PAYMENT_LINK_HOSTS: str = (
        "wipayfinancial.com,paypal.com,paypal.me,buy.stripe.com,square.link,"
        "checkout.square.site"
    )

    @model_validator(mode="after")
    def _wipay_return_is_https(self) -> PaymentsConfig:
        # WiPay sends the customer back here; a plain-http or host-less address would
        # be refused by the browser or leak the return (#2124).
        url = self.WIPAY_RESPONSE_URL
        if url is not None:
            parts = urlsplit(url)
            if parts.scheme != "https" or not parts.hostname:
                raise ValueError("PAYMENTS_WIPAY_RESPONSE_URL must be an https:// URL")
        return self

    @property
    def payment_link_hosts(self) -> tuple[str, ...]:
        """The allowlist as lower-case hostnames, in the configured order."""
        return tuple(
            entry.strip().lower()
            for entry in self.PAYMENT_LINK_HOSTS.split(",")
            if entry.strip()
        )

    @model_validator(mode="after")
    def _payment_link_hosts_are_hostnames(self) -> PaymentsConfig:
        for host in self.payment_link_hosts:
            if not is_plain_hostname(host):
                raise ValueError(
                    "PAYMENTS_PAYMENT_LINK_HOSTS takes bare hostnames such as "
                    "paypal.com, separated by commas"
                )
        return self

    @model_validator(mode="after")
    def _no_platform_fee_yet(self) -> PaymentsConfig:
        if self.GRENADA_PLATFORM_FEE_ENABLED:
            raise ValueError(
                "The Grenada platform fee is not built; the legal reading of the "
                "Payment System and Services Act 2025 is pending"
            )
        return self


def host_is_listed(hostname: str | None, hosts: Iterable[str]) -> bool:
    """True when ``hostname`` is one of ``hosts`` or a subdomain of one. Whole labels
    only: ``evilpaypal.com`` and ``paypal.com.evil.com`` are not ``paypal.com``."""
    if not hostname:
        return False
    name = hostname.lower()
    # The whole name must be plain labels: a backslash, ';', '%' or a space is never a
    # host a browser reaches the listed provider on (``evil.com\.paypal.com``).
    if not is_plain_hostname(name):
        return False
    return any(name == host or name.endswith("." + host) for host in hosts)


payments_settings = PaymentsConfig()
