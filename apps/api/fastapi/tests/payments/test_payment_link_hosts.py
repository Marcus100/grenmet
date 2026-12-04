"""The payment-link host allowlist (#1671 item 1): a business's own deposit link is
accepted only on a listed provider host, or a subdomain of one. Matching is on the
whole host label, so look-alike names are refused."""

import time

import pytest
from pydantic import ValidationError

from src.payments.config import PaymentsConfig, host_is_listed, is_plain_hostname

DEFAULT_HOSTS = (
    "wipayfinancial.com",
    "paypal.com",
    "paypal.me",
    "buy.stripe.com",
    "square.link",
    "checkout.square.site",
)


def test_the_default_allowlist_is_the_agreed_providers() -> None:
    assert PaymentsConfig().payment_link_hosts == DEFAULT_HOSTS


@pytest.mark.parametrize(
    "hostname",
    [
        "wipayfinancial.com",
        "gdsb.wipayfinancial.com",
        "paypal.com",
        "www.paypal.com",
        "paypal.me",
        "buy.stripe.com",
        "square.link",
        "checkout.square.site",
        "shop.checkout.square.site",
    ],
)
def test_listed_hosts_and_their_subdomains_are_accepted(hostname: str) -> None:
    assert host_is_listed(hostname, DEFAULT_HOSTS) is True


@pytest.mark.parametrize(
    "hostname",
    [
        "evilpaypal.com",  # a suffix without a dot before it
        "paypal.com.evil.com",  # the listed name in the middle
        "paypal.com.",  # a trailing dot is not the listed name
        "wipayfinancial.com.attacker.test",
        "notpaypal.me",
        "checkout.stripe.com",  # not on the list (only buy.stripe.com is)
        "stripe.com",
        "square.site",
        "",
        None,
    ],
)
def test_look_alike_and_unlisted_hosts_are_refused(hostname: str | None) -> None:
    assert host_is_listed(hostname, DEFAULT_HOSTS) is False


def test_the_host_match_ignores_case() -> None:
    assert host_is_listed("PayPal.COM", DEFAULT_HOSTS) is True


def test_the_allowlist_comes_from_the_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("PAYMENTS_PAYMENT_LINK_HOSTS", " Example.test, pay.example.org ")
    config = PaymentsConfig()
    assert config.payment_link_hosts == ("example.test", "pay.example.org")
    assert host_is_listed("shop.example.test", config.payment_link_hosts)
    assert not host_is_listed("paypal.com", config.payment_link_hosts)


@pytest.mark.parametrize(
    "value",
    ["https://paypal.com", "paypal.com/pay", "paypal.com paypal.me", "*.paypal.com"],
)
def test_an_allowlist_entry_must_be_a_bare_hostname(
    monkeypatch: pytest.MonkeyPatch, value: str
) -> None:
    monkeypatch.setenv("PAYMENTS_PAYMENT_LINK_HOSTS", value)
    with pytest.raises(ValidationError):
        PaymentsConfig()


@pytest.mark.parametrize(
    "hostname",
    [
        "evil.com\\.paypal.com",  # a backslash read as a slash by browsers
        "evil.com;.paypal.com",
        "evil.com%2f.paypal.com",
        "evil.com%5c.paypal.com",
        "evil.com\t.paypal.com",
        "paypal.com%2e.evil.com",
    ],
)
def test_a_host_that_is_not_plain_labels_is_refused(hostname: str) -> None:
    assert host_is_listed(hostname, DEFAULT_HOSTS) is False


def test_a_long_run_of_hyphens_is_refused_quickly() -> None:
    """The host check is linear: a pathological name is refused in well under a second
    (no nested repetition to backtrack through)."""
    hostile = "-" * 200_000 + ".example"
    started = time.perf_counter()
    assert is_plain_hostname(hostile) is False
    assert host_is_listed(hostile, DEFAULT_HOSTS) is False
    assert time.perf_counter() - started < 0.5


def test_label_and_length_limits() -> None:
    assert is_plain_hostname("a" + "-" * 61 + "b.example") is True  # 63 characters
    assert is_plain_hostname("a" * 64 + ".example") is False  # label over 63
    assert is_plain_hostname(".".join(["a" * 63] * 4)) is False  # over 253 in all
    assert is_plain_hostname("paypal.com.") is False  # an empty last label
    assert is_plain_hostname("paypal") is False  # a single label


@pytest.mark.parametrize(
    "value",
    ["203.0.113.5", "127.1", "2130706433", "example.123"],
)
def test_an_allowlist_entry_cannot_be_an_ip_literal_or_numeric_name(
    monkeypatch: pytest.MonkeyPatch, value: str
) -> None:
    """A top-level label is never all digits, so an address cannot be allowlisted."""
    monkeypatch.setenv("PAYMENTS_PAYMENT_LINK_HOSTS", value)
    with pytest.raises(ValidationError):
        PaymentsConfig()


def test_an_ip_literal_is_not_a_hostname() -> None:
    assert is_plain_hostname("203.0.113.5") is False
    assert is_plain_hostname("example.com") is True
