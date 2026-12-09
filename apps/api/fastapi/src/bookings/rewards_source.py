"""What Bookings adds to Barrels rewards (#2873): completed bookings.

Installed by ``register()`` from the Bookings manifest's ``registrations``, so the
rewards platform module imports no Bookings code. The summary reads
``bookings.completed`` from the completions Bookings says earn a reward
(``bookings.completions``), not from the qualifying-action ledger.
"""

import uuid
from typing import Any

from sqlalchemy import Select, Text, cast, select

from src.rewards import sources, summary

from . import completions


def completed(user_id: uuid.UUID) -> Select[Any]:
    """Completions Bookings says earn a reward (see ``bookings.completions``)."""
    rows = completions.staff_marked_completions(user_id).subquery("completions")
    return select(
        summary.source_label(sources.BOOKINGS_COMPLETED).label("source_type"),
        cast(rows.c.booking_id, Text).label("source_id"),
        rows.c.completed_at.label("occurred_at"),
    )


def register() -> None:
    summary.register_reader(sources.BOOKINGS_COMPLETED, completed)
