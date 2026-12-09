"""wxProducts' part of the daily climate newsletter (#2873): the forecast lines.

Installed by ``register()`` from the wxProducts manifest's ``registrations``, so
the subscriptions platform module imports no wxProducts code. Moved unchanged
from ``subscriptions.newsletter`` (``forecast_lines``, ``load_forecast_lines``).
"""

import logging
from datetime import datetime
from typing import Any

from sqlalchemy.exc import SQLAlchemyError

from src.subscriptions import newsletter

logger = logging.getLogger(__name__)

FORECAST_DAYS = 2


def forecast_lines(forecast: Any) -> list[str]:
    """One line per forecast day: the high and low in degrees Celsius (WMO units)."""
    lines: list[str] = []
    for period in forecast.periods[:FORECAST_DAYS]:
        parts: list[str] = []
        if period.high is not None:
            parts.append(f"high {round(period.high)} °C")
        if period.low is not None:
            parts.append(f"low {round(period.low)} °C")
        if parts:
            lines.append(f"{period.date}: {', '.join(parts)}")
    return lines


async def load_forecast_lines(now: datetime) -> list[str]:
    """Forecast summary from the weather products database; empty when unavailable."""
    from . import database as weather_database
    from . import forecast as weather_forecast

    weather = weather_database.create_session()
    if weather is None:
        return []
    async with weather:
        try:
            forecast = await weather_forecast.load_forecast(weather, now)
        except SQLAlchemyError, OSError, ValueError:
            logger.warning("Newsletter forecast unavailable")
            return []
    return forecast_lines(forecast)


def register() -> None:
    newsletter.set_forecast_source(load_forecast_lines)
