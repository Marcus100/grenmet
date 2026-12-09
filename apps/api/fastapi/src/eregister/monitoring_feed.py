"""The wis2box publication feed in the staff freshness report (#2873).

Installed by ``register()`` from the eRegister manifest's ``registrations`` so
monitoring imports no eRegister code. On only when a wis2box sink is configured.
"""

from datetime import timedelta

from src.monitoring.feeds import FeedRule, register_feed

from .config import wis2box_settings

WIS2BOX_PUBLICATIONS = FeedRule(
    "wis2box_publications",
    timedelta(minutes=15),
    lambda: wis2box_settings.sink is not None,
)


def register() -> None:
    register_feed(WIS2BOX_PUBLICATIONS)
