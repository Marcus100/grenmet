"""Expand one recurring calendar event into its occurrence starts (pure, no I/O).

A bounded subset of RFC 5545 recurrence, enough for appointments, classes and
standing meetings:

- ``RRULE`` with ``FREQ`` DAILY, WEEKLY, MONTHLY or YEARLY; ``INTERVAL``, ``COUNT``,
  ``UNTIL`` and ``WKST``; ``BYDAY`` with plain weekdays (no ordinal prefix such as
  ``1MO``) for DAILY, WEEKLY and MONTHLY.
- ``RDATE`` extra occurrences and ``EXDATE`` exclusions (date or date-time values).

Anything else (``BYMONTHDAY``, ``BYSETPOS``, ordinal ``BYDAY``, sub-daily
frequencies, and the like) is unsupported. Such a series is reported as incomplete:
only its first occurrence and its ``RDATE`` values block time, and the caller counts
the series as not fully expanded.

Expansion works on wall-clock days in the event's own zone, so a weekly 10:00 event
stays at 10:00 local across a daylight-saving change. Occurrences are reported as
naive UTC, the same shape as a booking's blocked range.

Each occurrence has its own end. A ``Length`` has nominal days (DURATION days and
weeks, all-day defaults) applied to the wall clock of each occurrence's own day, and
an exact clock part. An ``RDATE`` period may carry its own end, which ``rdate_ends``
supplies.

Bounds, so a hostile or huge feed cannot run long or flood the table:

- ``MAX_PERIODS`` caps the periods walked for one series;
- the caller passes a ``budget`` of occurrences inside the window; once it is spent
  the series stops and is reported incomplete.

A series without ``COUNT`` is walked from just before the window, so a daily event
that began years ago costs no more than the window itself.
"""

import re
from calendar import isleap, monthrange
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from src.utils.timezones import local_to_utc, utc_to_local

#: Periods walked for one series (about 55 years of daily events). Reaching it marks
#: the series incomplete.
MAX_PERIODS = 20_000
#: Largest INTERVAL accepted. Beyond it the series is unsupported (counted, not read).
MAX_INTERVAL = 10_000

_FREQS = frozenset({"DAILY", "WEEKLY", "MONTHLY", "YEARLY"})
_WEEKDAYS = {"MO": 0, "TU": 1, "WE": 2, "TH": 3, "FR": 4, "SA": 5, "SU": 6}
_SUPPORTED_KEYS = frozenset({"FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "WKST"})
_UNTIL = re.compile(r"^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$")
_PLAIN_DAY = re.compile(r"^(MO|TU|WE|TH|FR|SA|SU)$")


@dataclass(frozen=True)
class Rule:
    freq: str
    interval: int
    count: int | None
    #: Naive UTC, inclusive. None when the rule has no UNTIL.
    until: datetime | None
    #: Python weekdays (Monday is 0), or None when the rule has no BYDAY.
    weekdays: frozenset[int] | None
    week_start: int


@dataclass(frozen=True)
class Length:
    """How long one occurrence lasts: ``days`` nominal calendar days, applied to the
    wall clock in the event's zone, then ``clock`` of exact elapsed time."""

    days: int = 0
    clock: timedelta = timedelta(0)


def end_of(day: date, at: time, zone: ZoneInfo, length: Length) -> datetime:
    """The end of an occurrence that starts at wall clock ``day`` ``at`` in ``zone``,
    as naive UTC. The nominal days move the wall clock, so across a daylight-saving
    change the end keeps its local time; the clock part is exact."""
    target = datetime.combine(day, at) + timedelta(days=length.days)
    return local_to_utc(target.date(), target.time(), zone) + length.clock


@dataclass(frozen=True)
class Expansion:
    """Occurrences as ``(start, end)`` naive UTC pairs inside the window, and whether
    all of them were found. ``complete`` is False when the rule is unsupported, a bound
    was hit, or the budget ran out. The first occurrence is always in ``occurrences``
    when it falls inside the window, even then. ``periods`` is how many periods were
    walked, so the caller can share one walk budget across a feed."""

    occurrences: list[tuple[datetime, datetime]]
    complete: bool
    periods: int = 0

    @property
    def starts(self) -> list[datetime]:
        return [start for start, _ in self.occurrences]


def _until(value: str, zone: ZoneInfo) -> datetime | None:
    """UNTIL as naive UTC: a date ends at the end of that local day, a floating
    date-time is wall-clock in the event's zone, and a ``Z`` value is already UTC."""
    match = _UNTIL.match(value)
    if not match:
        return None
    year, month, day, hour, minute, second, utc_flag = match.groups()
    try:
        day_value = date(int(year), int(month), int(day))
        if hour is None:
            return local_to_utc(day_value, time(23, 59, 59), zone)
        at = time(int(hour), int(minute), int(second))
    except ValueError:
        return None
    if utc_flag:
        return datetime.combine(day_value, at)
    return local_to_utc(day_value, at, zone)


def parse_rule(value: str, zone: ZoneInfo) -> Rule | None:
    """Parse an RRULE value, or None when it is outside the supported subset."""
    parts: dict[str, str] = {}
    for item in value.split(";"):
        key, sep, raw = item.partition("=")
        if not sep:
            return None
        key = key.strip().upper()
        if key in parts or key not in _SUPPORTED_KEYS:
            return None
        parts[key] = raw.strip().upper()
    freq = parts.get("FREQ", "")
    if freq not in _FREQS:
        return None
    interval = 1
    if "INTERVAL" in parts:
        if (
            not parts["INTERVAL"].isdigit()
            or not 1 <= int(parts["INTERVAL"]) <= MAX_INTERVAL
        ):
            return None
        interval = int(parts["INTERVAL"])
    count: int | None = None
    if "COUNT" in parts:
        if not parts["COUNT"].isdigit() or int(parts["COUNT"]) < 1:
            return None
        count = int(parts["COUNT"])
    until = None
    if "UNTIL" in parts:
        until = _until(parts["UNTIL"], zone)
        if until is None:
            return None
    weekdays: frozenset[int] | None = None
    if "BYDAY" in parts:
        if freq == "YEARLY":
            return None
        days = parts["BYDAY"].split(",")
        if not all(_PLAIN_DAY.match(day) for day in days):
            return None
        weekdays = frozenset(_WEEKDAYS[day] for day in days)
    week_start = 0
    if "WKST" in parts:
        if parts["WKST"] not in _WEEKDAYS:
            return None
        week_start = _WEEKDAYS[parts["WKST"]]
    return Rule(freq, interval, count, until, weekdays, week_start)


def _week_start(day: date, week_start: int) -> date:
    return day - timedelta(days=(day.weekday() - week_start) % 7)


def _period_of(rule: Rule, first: date, day: date) -> int:
    """The index of the period that holds ``day``, counted from DTSTART's period."""
    if rule.freq == "DAILY":
        return (day - first).days
    if rule.freq == "WEEKLY":
        return (
            _week_start(day, rule.week_start) - _week_start(first, rule.week_start)
        ).days // 7
    if rule.freq == "MONTHLY":
        return (day.year * 12 + day.month) - (first.year * 12 + first.month)
    return day.year - first.year


def _days_of_period(rule: Rule, first: date, k: int) -> list[date]:
    """The days period ``k`` produces, in ascending order (DTSTART included if it
    belongs to the period; the caller skips it)."""
    step = k * rule.interval
    if rule.freq == "DAILY":
        day = first + timedelta(days=step)
        if rule.weekdays is None or day.weekday() in rule.weekdays:
            return [day]
        return []
    if rule.freq == "WEEKLY":
        week = _week_start(first, rule.week_start) + timedelta(weeks=step)
        wanted = rule.weekdays if rule.weekdays is not None else {first.weekday()}
        return sorted(
            week + timedelta(days=(weekday - rule.week_start) % 7) for weekday in wanted
        )
    if rule.freq == "MONTHLY":
        year, month_index = divmod(first.year * 12 + first.month - 1 + step, 12)
        month = month_index + 1
        last = monthrange(year, month)[1]
        if rule.weekdays is None:
            return [date(year, month, first.day)] if first.day <= last else []
        return [
            date(year, month, day_number)
            for day_number in range(1, last + 1)
            if date(year, month, day_number).weekday() in rule.weekdays
        ]
    year = first.year + step
    if first.month == 2 and first.day == 29 and not isleap(year):
        return []
    return [date(year, first.month, first.day)]


def expand(
    *,
    start: datetime,
    zone: ZoneInfo,
    first_utc: datetime,
    rule: str | None,
    rdates: list[datetime],
    exdates: set[datetime],
    exdate_days: set[date],
    length: Length,
    rdate_ends: dict[datetime, datetime] | None = None,
    window_start: datetime,
    window_end: datetime,
    budget: int,
    period_budget: int = MAX_PERIODS,
) -> Expansion:
    """Occurrences of one event inside ``[window_start, window_end)``.

    ``start`` is DTSTART as a naive wall clock in ``zone`` (a date at midnight for an
    all-day event); ``first_utc`` is the same instant as naive UTC. ``rdates`` and
    ``exdates`` are naive UTC; ``exdate_days`` holds the days named by date-only
    EXDATE values. ``length`` is the length of each occurrence, computed from its own
    day; ``rdate_ends`` gives the explicit end of an RDATE period, keyed by its start.
    ``budget`` is the number of occurrences this series may add to the window;
    ``period_budget`` caps the periods walked (the feed shares one budget across its
    series).
    """
    parsed = None
    complete = True
    if rule is not None:
        parsed = parse_rule(rule, zone)
        if parsed is None:
            complete = False
    time_of_day = start.time()
    first_day = start.date()
    explicit_ends = rdate_ends or {}

    def excluded(occurrence: datetime, day: date) -> bool:
        return occurrence in exdates or day in exdate_days

    def in_window(occurrence: datetime, end: datetime) -> bool:
        return occurrence < window_end and end > window_start

    first_end = end_of(first_day, time_of_day, zone, length)
    found: dict[datetime, datetime] = {first_utc: first_end}
    taken = (
        1 if in_window(first_utc, first_end) else 0
    )  # occurrences inside the window, for budget
    periods = 0
    try:
        if parsed is not None:
            generated = 1  # DTSTART is the first occurrence and counts toward COUNT
            # Walk from just before the window: an occurrence that starts before it can
            # still run into it, so look back by the event's length as well.
            lookback = timedelta(days=2 + length.days) + length.clock
            window_day = (window_start - lookback).date()
            if parsed.count is None:
                k = max(
                    0, _period_of(parsed, first_day, window_day) // parsed.interval - 1
                )
            else:
                k = 0
            limit = min(MAX_PERIODS, period_budget)
            stop = False
            while not stop:
                periods += 1
                if periods > limit:
                    complete = False
                    break
                for day in _days_of_period(parsed, first_day, k):
                    if day <= first_day:
                        continue
                    occurrence = local_to_utc(day, time_of_day, zone)
                    if parsed.until is not None and occurrence > parsed.until:
                        stop = True
                        break
                    if parsed.count is not None and generated >= parsed.count:
                        stop = True
                        break
                    generated += 1
                    if occurrence >= window_end:
                        stop = True
                        break
                    end = end_of(day, time_of_day, zone, length)
                    if not in_window(occurrence, end) or excluded(occurrence, day):
                        continue
                    if taken >= budget:
                        complete = False
                        stop = True
                        break
                    found[occurrence] = end
                    taken += 1
                k += 1
        for extra in rdates:
            # An RDATE keeps its own wall-clock time, not DTSTART's. Its nominal days
            # move that wall clock; a clock-only length is exact elapsed time.
            extra_local = utc_to_local(extra, zone).replace(tzinfo=None)
            extra_day = extra_local.date()
            if extra in explicit_ends:
                end = explicit_ends[extra]
            elif length.days:
                end = end_of(extra_day, extra_local.time(), zone, length)
            else:
                end = extra + length.clock
            if not in_window(extra, end) or excluded(extra, extra_day):
                continue
            if extra in found:
                # The same instant twice: the longer end blocks the whole time.
                found[extra] = max(found[extra], end)
                continue
            if taken >= budget:
                complete = False
                break
            found[extra] = end
            taken += 1
    except OverflowError, ValueError:
        # Dates past what Python can represent (a huge INTERVAL, the year 9999 edge):
        # the series is incomplete, and the feed read goes on.
        complete = False
    # An excluded DTSTART is removed only when the series was read in full. An
    # incomplete series keeps its first occurrence blocking, the conservative choice.
    if complete and (first_utc in exdates or first_day in exdate_days):
        found.pop(first_utc, None)
    occurrences = sorted(
        (start, end) for start, end in found.items() if in_window(start, end)
    )
    return Expansion(occurrences=occurrences, complete=complete, periods=periods)
