"""Feed rules that products install (#2873): monitoring imports no product.

A product whose data feed staff should watch registers a ``FeedRule`` from its
manifest ``registrations`` (``register_feed``). ``service.feed_rules`` reports the
platform feeds first, then these in registration order. A product left out of
``src/domains.py`` simply has no feed in the freshness report.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta


@dataclass(frozen=True)
class FeedRule:
    """How long a feed may go without a success, and whether it is switched on."""

    name: str
    max_age: timedelta
    enabled: Callable[[], bool]


_product_feeds: dict[str, FeedRule] = {}


def register_feed(rule: FeedRule) -> None:
    """Add a product's feed to the freshness report; one rule per feed name."""
    existing = _product_feeds.get(rule.name)
    if existing is not None and existing != rule:
        msg = f"feed {rule.name!r} is already registered"
        raise ValueError(msg)
    _product_feeds[rule.name] = rule


def product_feeds() -> tuple[FeedRule, ...]:
    return tuple(_product_feeds.values())
