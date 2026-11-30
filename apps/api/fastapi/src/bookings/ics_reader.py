"""Read an external ICS calendar into busy periods (pure, no database, no network).

A small RFC 5545 reader for ``VEVENT`` busy time. It keeps only ``(start, end)``
in naive UTC, the same shape as a booking's blocked range. It never keeps a title,
description, location or attendee: an imported busy period carries no reason.

Rules:

- Lines are unfolded (a line starting with a space or tab continues the last).
- ``DTSTART``/``DTEND`` may be UTC (``Z``), local with a ``TZID`` (converted from
  that zone, or the business zone if the zone is unknown), floating (the business
  zone), or all-day ``DATE`` (the local days, end exclusive).
- ``DURATION`` may stand in for ``DTEND``. With neither, an all-day event is one
  day and a timed event is zero length (dropped).
- ``TRANSP:TRANSPARENT`` and ``STATUS:CANCELLED`` events are skipped.
- A recurring event (``RRULE``) is not expanded: it is counted in
  ``recurring_skipped`` so Studio can warn that its later occurrences are not blocked.
- Events that do not overlap the window, or whose values do not parse, are dropped.
"""

import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from src.utils.timezones import local_to_utc

Interval = tuple[datetime, datetime]

_DATE = re.compile(r"^(\d{4})(\d{2})(\d{2})$")
_DATETIME = re.compile(r"^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$")
_DURATION = re.compile(
    r"^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$"
)


class IcsReadError(Exception):
    """The body is not an iCalendar object."""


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


def _parse_line(line: str) -> tuple[str, _Prop]:
    head, _, value = line.partition(":")
    name, *raw_params = head.split(";")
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


def _moment(prop: _Prop, business: ZoneInfo) -> tuple[datetime, bool] | None:
    """The value as naive UTC, and whether it was an all-day DATE. None if invalid."""
    value = prop.value
    if date_match := _DATE.match(value):
        try:
            day = date(*map(int, date_match.groups()))
        except ValueError:
            return None
        return local_to_utc(day, time(0), business), True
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
        return local, False
    zone = _zone(prop.params.get("TZID"), business)
    return local_to_utc(local.date(), local.time(), zone), False


def _duration(value: str) -> timedelta | None:
    match = _DURATION.match(value)
    if not match or not any(match.groups()[1:]):
        return None
    sign, weeks, days, hours, minutes, seconds = match.groups()
    total = timedelta(
        weeks=int(weeks or 0),
        days=int(days or 0),
        hours=int(hours or 0),
        minutes=int(minutes or 0),
        seconds=int(seconds or 0),
    )
    return -total if sign == "-" else total


def _span(props: dict[str, _Prop], business: ZoneInfo) -> Interval | None:
    start_prop = props.get("DTSTART")
    if start_prop is None:
        return None
    start_parsed = _moment(start_prop, business)
    if start_parsed is None:
        return None
    start, all_day = start_parsed
    if all_day:
        start_day = date.fromisoformat(
            f"{start_prop.value[:4]}-{start_prop.value[4:6]}-{start_prop.value[6:8]}"
        )
    if "DTEND" in props:
        end_parsed = _moment(props["DTEND"], business)
        if end_parsed is None:
            return None
        end = end_parsed[0]
    elif "DURATION" in props:
        span = _duration(props["DURATION"].value)
        if span is None:
            return None
        end = start + span
    elif all_day:
        end = local_to_utc(start_day + timedelta(days=1), time(0), business)
    else:
        return None
    if end <= start:
        return None
    return start, end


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
    body has no ``BEGIN:VCALENDAR``.
    """
    # utf-8-sig drops a leading byte-order mark, which some exporters write.
    lines = _unfold(body.decode("utf-8-sig", errors="replace"))
    if not any(line.upper() == "BEGIN:VCALENDAR" for line in lines):
        raise IcsReadError("not an iCalendar object")

    busy: list[Interval] = []
    recurring = 0
    invalid = 0
    in_event = False
    props: dict[str, _Prop] = {}
    for line in lines:
        name, prop = _parse_line(line)
        if name == "BEGIN" and prop.value.upper() == "VEVENT":
            in_event, props = True, {}
            continue
        if name == "END" and prop.value.upper() == "VEVENT":
            in_event = False
            if "RRULE" in props:
                recurring += 1
            elif props.get("TRANSP", _Prop({}, "")).value.upper() != "TRANSPARENT" and (
                props.get("STATUS", _Prop({}, "")).value.upper() != "CANCELLED"
            ):
                try:
                    span = _span(props, zone)
                except OverflowError, ValueError:
                    # A date outside what Python can represent: skip this event only.
                    invalid += 1
                    span = None
                if span is not None:
                    # Clip to the horizon: busy time outside it is not needed.
                    start, end = max(span[0], window_start), min(span[1], window_end)
                    if end > start:
                        busy.append((start, end))
            continue
        if in_event and name not in props:
            props[name] = prop
    return FeedReading(busy=busy, recurring_skipped=recurring, invalid_events=invalid)
