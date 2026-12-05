"""Salesbus constants: the permission key and the size limits of a run."""

from enum import Enum

#: Organisation-bound (ADR-0063, decision 2.2). Covers routes, runs, visits and the
#: end-of-day summary; drivers and the office hold the same key in the MVP.
VANS_MANAGE_KEY = "commerce.vans.manage"

ROUTE_NAME_MAX_LENGTH = 120
STOP_LABEL_MAX_LENGTH = 120
MAX_STOPS_PER_ROUTE = 200
MAX_LINES_PER_VISIT = 200
MAX_LINE_QUANTITY = 100_000
#: Base units one line may carry (quantity x units per unit); keeps totals sane.
MAX_LINE_BASE_QUANTITY = 1_000_000_000
NOTE_MAX_LENGTH = 500
SKIP_REASON_MAX_LENGTH = 200
#: A visit's arrival may be at most this many hours before the run's local date
#: starts or after it ends (late entry, clock drift), never a different week.
ARRIVAL_SLACK_HOURS = 12


class VisitOutcome(str, Enum):
    VISITED = "visited"
    SKIPPED = "skipped"
