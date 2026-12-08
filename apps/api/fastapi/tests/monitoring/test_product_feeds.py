"""Products install their feeds in the freshness report (#2873)."""

from datetime import timedelta

import pytest

from src.eregister.monitoring_feed import WIS2BOX_PUBLICATIONS
from src.models_guidance.monitoring_feed import MODEL_GUIDANCE
from src.monitoring import feeds, service


def test_eregister_and_models_guidance_register_their_feeds() -> None:
    # src.database ran every manifest's registrations when the app was imported.
    rules = service.feed_rules()
    assert WIS2BOX_PUBLICATIONS in rules
    assert MODEL_GUIDANCE in rules
    names = [rule.name for rule in rules]
    assert len(names) == len(set(names))
    assert names[0] == "cap_feeds"


def test_a_feed_name_holds_one_rule(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(feeds, "_product_feeds", {})
    rule = feeds.FeedRule("demo", timedelta(minutes=5), lambda: True)

    feeds.register_feed(rule)
    feeds.register_feed(rule)

    assert feeds.product_feeds() == (rule,)
    with pytest.raises(ValueError, match="already registered"):
        feeds.register_feed(feeds.FeedRule("demo", timedelta(hours=1), lambda: True))
