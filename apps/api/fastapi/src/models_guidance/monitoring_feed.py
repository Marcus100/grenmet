"""The model guidance feed in the staff freshness report (#2873).

Installed by ``register()`` from the models_guidance manifest's ``registrations``
so monitoring imports no models_guidance code. On only when guidance is enabled.
"""

from datetime import timedelta

from src.monitoring.feeds import FeedRule, register_feed

from .config import guidance_settings

MODEL_GUIDANCE = FeedRule(
    "model_guidance",
    timedelta(hours=3),
    lambda: guidance_settings.ENABLED,
)


def register() -> None:
    register_feed(MODEL_GUIDANCE)
