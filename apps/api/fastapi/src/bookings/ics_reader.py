"""Read an external ICS calendar into busy periods (pure, no database, no network).

A small RFC 5545 reader for top-level ``VEVENT`` busy time. It keeps only
``(start, end)`` in naive UTC, the same shape as a booking's blocked range. It never
keeps a title, description, location or attendee: an imported busy period carries no
reason.

Rules:

- Lines are unfolded (a line starting with a space or tab continues the last). A
  leading UTF-8 byte-order mark is accepted.
- Only properties of a ``VEVENT`` directly inside the ``VCALENDAR`` count. Properties
  of nested components (``VALARM`` and the like) never leak into the event.
- ``DTSTART``/``DTEND`` may be UTC (``Z``), local with a ``TZID`` (converted from that
  zone, or the business zone if the zone is unknown), floating (the business zone),
  or all-day ``DATE`` (the local days, end exclusive).
- ``DURATION`` may stand in for ``DTEND``. Its day and week parts are nominal: each
  occurrence applies them to its own wall clock in the event's zone, so a day across a
  daylight-saving change is still one day and keeps its local end time. Its time part
  is exact, and so is ``DTEND`` minus ``DTSTART``. With neither, an all-day event is
  one nominal day and a timed event has no end, so it is unusable (counted as invalid).
- ``TRANSP:TRANSPARENT`` and ``STATUS:CANCELLED`` events are not busy.
- A recurring event (``RRULE`` and ``RDATE``, minus ``EXDATE``) is expanded inside the
  window by ``ics_recurrence``. Each occurrence blocks for the event's length. An
  ``RDATE`` period blocks for its own end or duration, not the series' length. A series
  the reader cannot expand in full (an unsupported rule, a bound hit, or the feed's
  budget of ``MAX_RECURRING_OCCURRENCES`` spent) still blocks its first occurrence and
  whatever it did expand, and is counted in ``recurring_skipped``, which Studio
  reports.
- An event the reader cannot use is skipped and counted in ``invalid_events``: dates
  that cannot be represented (out of range, overflow), impossible dates (``20260230``),
  a missing end, or an end before the start. Other events still block. Busy time is
  clipped to the requested window.
- A calendar that is not closed (missing ``END:VCALENDAR``, an unterminated component,
  or an ``END`` that does not match) is refused, so a truncated body never replaces a
  feed's last known busy time.
"""

import re
from dataclasses import dataclass, field, replace
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from src.utils.timezones import local_to_utc

from . import ics_recurrence
from .ics_recurrence import Length

Interval = tuple[datetime, datetime]

#: Occurrences one feed may add from its recurring series in one read. Past it, the
#: rest of a series is counted in ``recurring_skipped`` instead of expanded.
MAX_RECURRING_OCCURRENCES = 5000
#: Periods all of one feed's recurring series may walk in one read, so many long
#: series cannot multiply the work. Past it, the rest of the series is not expanded.
MAX_FEED_PERIODS = 200_000

_UTC = ZoneInfo("UTC")
_DATE = re.compile(r"^(\d{4})(\d{2})(\d{2})$")
_DATETIME = re.compile(r"^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$")
_DURATION = re.compile(
    r"^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$"
)
_EVENT_PATH = ["VCALENDAR", "VEVENT"]


class IcsReadError(Exception):
    """The body is not a complete iCalendar object."""


@dataclass(frozen=True)
class FeedReading:
    busy: list[Interval] = field(default_factory=list)
    recurring_skipped: int = 0
    #: Events whose dates cannot be represented (out of range, overflow): skipped.
    invalid_events: int = 0


@dataclass(frozen=True)
class _Prop:
    params: dict[str, str]
    value: str


@dataclass(frozen=True)
class _Moment:
    utc: datetime  # naive UTC
    local: datetime  # naive wall clock in ``zone``
    zone: ZoneInfo
    all_day: bool


def _unfold(text: str) -> list[str]:
    """Join folded lines. Fragments are collected and joined once, so a body with
    many continuation lines stays linear (no repeated string concatenation)."""
    pieces: list[list[str]] = []
    for raw in re.split(r"\r\n|\r|\n", text):
        if raw[:1] in (" ", "\t") and pieces:
            pieces[-1].append(raw[1:])
        elif raw:
            pieces.append([raw])
    return ["".join(parts) for parts in pieces]


def _split_unquoted(text: str, separator: str, limit: int = -1) -> list[str]:
    """Split ``text`` on ``separator`` outside double quotes (RFC 5545 parameter
    values may be quoted and then contain ``:``, ``;`` or ``,``). At most ``limit``
    splits when ``limit`` is positive."""
    parts: list[str] = []
    current: list[str] = []
    quoted = False
    splits = 0
    for char in text:
        if char == '"':
            quoted = not quoted
        elif char == separator and not quoted and (limit < 0 or splits < limit):
            parts.append("".join(current))
            current = []
            splits += 1
            continue
        current.append(char)
    parts.append("".join(current))
    return parts


def _parse_line(line: str) -> tuple[str, _Prop]:
    """A content line: ``NAME;PARAM=value;...:VALUE``, quote-aware throughout."""
    head, *rest = _split_unquoted(line, ":", limit=1)
    value = rest[0] if rest else ""
    name, *raw_params = _split_unquoted(head, ";")
    params: dict[str, str] = {}
    for raw in raw_params:
        key, _, param = raw.partition("=")
        params[key.strip().upper()] = param.strip().strip('"')
    return name.strip().upper(), _Prop(params, value.strip())


def _zone(tzid: str | None, business: ZoneInfo) -> ZoneInfo:
    if not tzid:
        return business
    try:
        return ZoneInfo(tzid)
    except ZoneInfoNotFoundError, ValueError:
        return business


def _moment(prop: _Prop, business: ZoneInfo) -> _Moment | None:
    """The value as UTC and as wall clock, or None when it does not parse."""
    value = prop.value
    if date_match := _DATE.match(value):
        try:
            day = date(*map(int, date_match.groups()))
        except ValueError:
            return None
        local = datetime.combine(day, time(0))
        return _Moment(local_to_utc(day, time(0), business), local, business, True)
    match = _DATETIME.match(value)
    if not match:
        return None
    year, month, day_of, hour, minute, second, utc_flag = match.groups()
    try:
        local = datetime(
            int(year),
            int(month),
            int(day_of),
            int(hour),
            int(minute),
            int(second or 0),
        )
    except ValueError:
        return None
    if utc_flag:
        return _Moment(local, local, _UTC, False)
    zone = _zone(prop.params.get("TZID"), business)
    return _Moment(local_to_utc(local.date(), local.time(), zone), local, zone, False)


@dataclass(frozen=True)
class _Duration:
    negative: bool
    days: int  # weeks and days, applied to the wall clock
    clock: timedelta  # hours, minutes and seconds, exact


def _duration(value: str) -> _Duration | None:
    match = _DURATION.match(value)
    if not match or not any(match.groups()[1:]):
        return None
    sign, weeks, days, hours, minutes, seconds = match.groups()
    return _Duration(
        negative=sign == "-",
        days=int(weeks or 0) * 7 + int(days or 0),
        clock=timedelta(
            hours=int(hours or 0), minutes=int(minutes or 0), seconds=int(seconds or 0)
        ),
    )


def _span(
    props: dict[str, _Prop], business: ZoneInfo
) -> tuple[Interval, Length] | None:
    """The first occurrence as ``(start, end)`` and the length every occurrence keeps.

    Days are nominal (per occurrence, in the event's zone); clock time and DTEND minus
    DTSTART are exact.
    """
    start_prop = props.get("DTSTART")
    if start_prop is None:
        return None
    start = _moment(start_prop, business)
    if start is None:
        return None
    if "DTEND" in props:
        end_parsed = _moment(props["DTEND"], business)
        if end_parsed is None:
            return None
        if start.all_day and end_parsed.all_day:
            # Whole days: the day count is nominal, like a DURATION of days.
            days = (end_parsed.local.date() - start.local.date()).days
            length = Length(days=days)
        else:
            length = Length(clock=end_parsed.utc - start.utc)
    elif "DURATION" in props:
        span = _duration(props["DURATION"].value)
        if span is None or span.negative:
            return None
        length = Length(days=span.days, clock=span.clock)
    elif start.all_day:
        length = Length(days=1)
    else:
        return None
    end = ics_recurrence.end_of(
        start.local.date(), start.local.time(), start.zone, length
    )
    if end <= start.utc:
        return None
    return (start.utc, end), length


def _keep(
    busy: list[Interval], start: datetime, end: datetime, window: Interval
) -> None:
    """Add ``[start, end)`` clipped to the window, when any of it is left."""
    clipped_start, clipped_end = max(start, window[0]), min(end, window[1])
    if clipped_end > clipped_start:
        busy.append((clipped_start, clipped_end))


def _repeat_values(prop: _Prop, zone: ZoneInfo) -> list[_Moment] | None:
    """The moments of an EXDATE line, or None when one value does not parse."""
    moments: list[_Moment] = []
    for part in prop.value.split(","):
        moment = _moment(_Prop(prop.params, part.split("/", 1)[0].strip()), zone)
        if moment is None:
            return None
        moments.append(moment)
    return moments


def _period_end(
    value: str, params: dict[str, str], start: datetime, dtstart: _Moment
) -> datetime | None:
    """The end of an RDATE PERIOD: its own end instant, or its own duration after the
    period start (RFC 5545 3.8.5.2). None when it is unreadable or does not run
    forward, so the series is then reported incomplete."""
    if not value:
        return None
    span = _duration(value)
    if span is not None:
        if span.negative:
            return None
        if span.days:
            # Nominal days: move the period's own wall clock in the event's zone.
            local_start = start.replace(tzinfo=_UTC).astimezone(dtstart.zone)
            target = local_start.replace(tzinfo=None) + timedelta(days=span.days)
            end = local_to_utc(target.date(), target.time(), dtstart.zone) + span.clock
        else:
            end = start + span.clock
    else:
        end_moment = _moment(_Prop(params, value), dtstart.zone)
        if end_moment is None or end_moment.all_day:
            return None
        end = end_moment.utc
    return end if end > start else None


def _rdate_values(
    prop: _Prop, dtstart: _Moment
) -> list[tuple[datetime, datetime | None]] | None:
    """Each RDATE value as ``(start, explicit end or None)``, naive UTC, or None when
    one value does not parse. A date-only value takes DTSTART's wall-clock time."""
    values: list[tuple[datetime, datetime | None]] = []
    for part in prop.value.split(","):
        head, slash, tail = part.partition("/")
        moment = _moment(_Prop(prop.params, head.strip()), dtstart.zone)
        if moment is None:
            return None
        if moment.all_day:
            start = local_to_utc(
                moment.local.date(), dtstart.local.time(), dtstart.zone
            )
        else:
            start = moment.utc
        if not slash:
            values.append((start, None))
            continue
        end = _period_end(tail.strip(), prop.params, start, dtstart)
        if end is None:
            return None
        values.append((start, end))
    return values


def _expand_series(
    props: dict[str, _Prop],
    repeats: dict[str, list[_Prop]],
    *,
    zone: ZoneInfo,
    first: Interval,
    length: Length,
    window: Interval,
    budget: int,
    period_budget: int,
) -> ics_recurrence.Expansion:
    """Guarded: a date that cannot be represented makes the series incomplete.

    The first occurrence still blocks, and the feed read goes on.
    """
    try:
        return _expand_series_unguarded(
            props,
            repeats,
            zone=zone,
            first=first,
            length=length,
            window=window,
            budget=budget,
            period_budget=period_budget,
        )
    except OverflowError, ValueError:
        return ics_recurrence.Expansion(occurrences=[first], complete=False)


def _expand_series_unguarded(
    props: dict[str, _Prop],
    repeats: dict[str, list[_Prop]],
    *,
    zone: ZoneInfo,
    first: Interval,
    length: Length,
    window: Interval,
    budget: int,
    period_budget: int,
) -> ics_recurrence.Expansion:
    """Occurrences of one recurring VEVENT inside the window (see ``ics_recurrence``).

    A date-only RDATE or EXDATE names a day and takes DTSTART's wall-clock time.
    """
    dtstart = _moment(props["DTSTART"], zone)
    if dtstart is None:  # _span already parsed DTSTART, so this cannot happen
        return ics_recurrence.Expansion(occurrences=[first], complete=False)
    readable = True
    rdates: list[datetime] = []
    rdate_ends: dict[datetime, datetime] = {}
    for prop in repeats.get("RDATE", []):
        values = _rdate_values(prop, dtstart)
        if values is None:
            readable = False
            continue
        for start, end in values:
            rdates.append(start)
            if end is not None:
                rdate_ends[start] = end
    exdates: set[datetime] = set()
    exdate_days: set[date] = set()
    for prop in repeats.get("EXDATE", []):
        moments = _repeat_values(prop, dtstart.zone)
        if moments is None:
            readable = False
            continue
        for moment in moments:
            if moment.all_day:
                exdate_days.add(moment.local.date())
            else:
                exdates.add(moment.utc)
    expansion = ics_recurrence.expand(
        start=dtstart.local,
        zone=dtstart.zone,
        first_utc=first[0],
        rule=props["RRULE"].value if "RRULE" in props else None,
        rdates=rdates,
        exdates=exdates,
        exdate_days=exdate_days,
        length=length,
        rdate_ends=rdate_ends,
        window_start=window[0],
        window_end=window[1],
        budget=budget,
        period_budget=period_budget,
    )
    if not readable:
        return replace(expansion, complete=False)
    return expansion


def _finish(
    props: dict[str, _Prop],
    repeats: dict[str, list[_Prop]],
    *,
    zone: ZoneInfo,
    window_start: datetime,
    window_end: datetime,
    busy: list[Interval],
    counts: list[int],
    budget: list[int],
    periods: list[int],
) -> None:
    """Record one top-level VEVENT: its busy occurrences, and whether it recurs.

    ``budget[0]`` is the occurrences this feed may still add from recurring series,
    and ``periods[0]`` the periods it may still walk; the caller shares both across
    events.
    """
    if props.get("TRANSP", _Prop({}, "")).value.upper() == "TRANSPARENT":
        return
    if props.get("STATUS", _Prop({}, "")).value.upper() == "CANCELLED":
        return
    try:
        found = _span(props, zone)
    except OverflowError, ValueError:
        # A date outside what Python can represent: treated as unusable below.
        found = None
    if found is None:
        # An event the reader cannot use (impossible date, missing or reversed end):
        # counted, so a bad date never hides a busy time silently (#2202).
        counts[1] += 1
        return
    (start, end), length = found
    window = (window_start, window_end)
    if "RRULE" not in props and "RDATE" not in repeats:
        _keep(busy, start, end, window)
        return
    expansion = _expand_series(
        props,
        repeats,
        zone=zone,
        first=(start, end),
        length=length,
        window=window,
        budget=budget[0],
        period_budget=periods[0],
    )
    if not expansion.complete:
        counts[0] += 1
    budget[0] = max(0, budget[0] - len(expansion.occurrences))
    periods[0] = max(0, periods[0] - expansion.periods)
    for occurrence_start, occurrence_end in expansion.occurrences:
        _keep(busy, occurrence_start, occurrence_end, window)


def read_busy(
    body: bytes,
    *,
    zone: ZoneInfo,
    window_start: datetime,
    window_end: datetime,
) -> FeedReading:
    """Busy periods in ``[window_start, window_end)`` and the recurring count.

    ``window_*`` and every returned value are naive UTC. ``zone`` is the business
    zone used for floating and unknown-zone times. Raises ``IcsReadError`` if the
    body is not a complete calendar.
    """
    # utf-8-sig drops a leading byte-order mark, which some exporters write.
    lines = _unfold(body.decode("utf-8-sig", errors="replace"))
    stack: list[str] = []
    props: dict[str, _Prop] = {}
    repeats: dict[str, list[_Prop]] = {}
    busy: list[Interval] = []
    counts = [0, 0]  # [series not fully expanded, invalid events]
    budget = [MAX_RECURRING_OCCURRENCES]
    periods = [MAX_FEED_PERIODS]
    saw_calendar = False
    closed = False
    for line in lines:
        name, prop = _parse_line(line)
        value = prop.value.upper()
        if name == "BEGIN":
            if not stack and value == "VCALENDAR":
                saw_calendar = True
            stack.append(value)
            if stack == _EVENT_PATH:
                props = {}
                repeats = {}
            continue
        if name == "END":
            if not stack or stack[-1] != value:
                raise IcsReadError("malformed calendar")
            if stack == _EVENT_PATH:
                _finish(
                    props,
                    repeats,
                    zone=zone,
                    window_start=window_start,
                    window_end=window_end,
                    busy=busy,
                    counts=counts,
                    budget=budget,
                    periods=periods,
                )
            stack.pop()
            if not stack and value == "VCALENDAR":
                closed = True
            continue
        # Only the event's own properties: nested components have their own scope.
        if stack == _EVENT_PATH:
            if name in ("RDATE", "EXDATE"):
                # These may repeat, one line per list.
                repeats.setdefault(name, []).append(prop)
            elif name not in props:
                props[name] = prop
    if not saw_calendar or not closed or stack:
        raise IcsReadError("incomplete calendar")
    return FeedReading(busy=busy, recurring_skipped=counts[0], invalid_events=counts[1])
