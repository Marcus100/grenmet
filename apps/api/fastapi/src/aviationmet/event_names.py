"""The names of the integration events aviationmet publishes (#2887).

Kept free of model imports because ``register.py`` reads it before any session or
table exists. ``events.py`` holds the payload and the publishing call.
"""

from src.domain_manifest import EventDef

PUBLISHER = "aviationmet"
SCHEMA = "src.aviationmet.events:WarningEvent"

#: Warning kind (``WarningKind`` value) to the event noun.
NOUNS = {"aerodrome": "aerodrome_warning", "wind_shear": "wind_shear_warning"}
#: Step (a ``TransmissionAction`` value, or "expire") to the past tense.
STEPS = {"issue": "issued", "cancel": "cancelled", "expire": "expired"}

EVENT_NAMES: dict[tuple[str, str], str] = {
    (kind, step): f"{PUBLISHER}.{noun}_{past}"
    for kind, noun in NOUNS.items()
    for step, past in STEPS.items()
}
EVENTS = tuple(EventDef(name, SCHEMA) for name in EVENT_NAMES.values())
