"""The weather report at the time of an incident (#1876).

Stored on the incident as the raw METAR or SPECI text, its station and its time,
so the record still reads the same if the observation store later changes. The
report comes from ``src.aerodrome_reports``: the Met Service's observation nearest
the incident's time, provided by ``wxproducts`` without incidents importing it
(#2888, ADR-0077). When no report is available, it can be typed in by hand and
is marked ``manual``.
"""

import re
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from src import aerodrome_reports
from src.aerodrome_reports import AerodromeReport as Report
from src.exceptions import AppException, AppValidationError

from . import service
from .exceptions import IncidentConflictError
from .models import Incident, IncidentStatus

STATION = re.compile(r"^[A-Z]{4}$")

SOURCE_OBSERVATION = "observation"
SOURCE_MANUAL = "manual"


class WeatherNotAvailableError(AppException):
    def __init__(self, message: str) -> None:
        super().__init__(message, 404)


async def nearest_report(station: str, at: datetime) -> Report | None:
    """The report of ``station`` nearest ``at`` (naive UTC), or ``None``."""
    return await aerodrome_reports.nearest(station, at)


async def set_weather(
    session: AsyncSession,
    *,
    organisation_id: str,
    incident_id: str,
    station: str,
    report: str | None,
    observed_at: datetime | None,
) -> Incident:
    """Attach the weather report: looked up when ``report`` is left out, typed in
    otherwise. Replacing it is allowed until the incident closes and is audited."""
    code = station.strip().upper()
    if not STATION.match(code):
        raise AppValidationError("The station is a four-letter ICAO location indicator")
    typed = (report or "").strip()
    found: Report | None = None
    if not typed:
        # Looked up before the row lock: it uses another database connection.
        incident = await service.get_incident(
            session, organisation_id=organisation_id, incident_id=incident_id
        )
        found = await nearest_report(code, incident.occurred_at)
        if found is None:
            raise WeatherNotAvailableError(
                "No weather report was found for that station near the incident's "
                "time; type the report in instead"
            )
    looked_up_for = incident.occurred_at if found is not None else None
    incident = await service.get_incident(
        session, organisation_id=organisation_id, incident_id=incident_id, lock=True
    )
    if incident.status == IncidentStatus.CLOSED.value:
        raise IncidentConflictError("This incident is closed; reopen it to change it")
    if looked_up_for is not None and incident.occurred_at != looked_up_for:
        # The incident's time was changed while the report was being looked up.
        raise IncidentConflictError(
            "The incident's time changed while the weather was looked up; try again"
        )
    if found is not None:
        incident.weather_station = found.station
        incident.weather_observed_at = found.observed_at
        incident.weather_report = found.text
        incident.weather_source = SOURCE_OBSERVATION
    else:
        incident.weather_station = code
        incident.weather_observed_at = (
            service.naive_utc(observed_at) if observed_at else incident.occurred_at
        )
        incident.weather_report = typed[:1000]
        incident.weather_source = SOURCE_MANUAL
    await session.flush()
    return incident
