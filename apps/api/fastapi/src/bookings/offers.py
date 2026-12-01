"""What a provider charges and how long they take for a service (#2054, gap 6).

A provider can set their own price and length for a service (``provider_service``
``price_minor`` and ``duration_minutes``; null means the service's own value). Every
read of a booking's price or length goes through :func:`effective_offer` (one provider)
or the SQL helpers here (many providers), so the rule lives in one place.

Buffers, add-on prices and the service's deposit stay on the service. A deposit is
planned from the offer's price (``deposit_payments``).
"""

import uuid
from dataclasses import dataclass

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import Provider, ProviderService, Service


@dataclass(frozen=True)
class Offer:
    """One provider's price and length for a service, before add-ons."""

    price_minor: int
    duration_min: int


@dataclass(frozen=True)
class OfferRange:
    """The lowest and highest effective values across the providers of a service."""

    price_min_minor: int
    price_max_minor: int
    duration_min: int
    duration_max_min: int

    @property
    def price_varies(self) -> bool:
        return self.price_min_minor != self.price_max_minor

    @property
    def duration_varies(self) -> bool:
        return self.duration_min != self.duration_max_min


def effective_offer(service: Service, link: ProviderService | None) -> Offer:
    """The price and length a provider's booking uses. ``link`` is the provider's
    ``provider_service`` row for the service, or None when there is none."""
    price = service.price_minor
    duration = service.duration_min
    if link is not None:
        if link.price_minor is not None:
            price = link.price_minor
        if link.duration_minutes is not None:
            duration = link.duration_minutes
    return Offer(price_minor=price, duration_min=duration)


def _price() -> ColumnElement[int]:
    return func.coalesce(ProviderService.price_minor, Service.price_minor)


def _duration() -> ColumnElement[int]:
    return func.coalesce(ProviderService.duration_minutes, Service.duration_min)


async def provider_offers(
    session: AsyncSession, organisation_id: str, service_id: uuid.UUID
) -> dict[uuid.UUID, Offer]:
    """The effective offer of every active provider who offers ``service_id``."""
    rows = await session.execute(
        select(
            ProviderService.provider_id,
            ProviderService.price_minor,
            ProviderService.duration_minutes,
            Service.price_minor,
            Service.duration_min,
        )
        .join(Service, Service.id == ProviderService.service_id)
        .join(Provider, Provider.id == ProviderService.provider_id)
        .where(
            Provider.organisation_id == organisation_id,
            Provider.active.is_(True),
            ProviderService.service_id == service_id,
        )
    )
    offers: dict[uuid.UUID, Offer] = {}
    for provider_id, price, duration, base_price, base_duration in rows:
        offers[provider_id] = Offer(
            price_minor=base_price if price is None else price,
            duration_min=base_duration if duration is None else duration,
        )
    return offers


async def offer_ranges(
    session: AsyncSession, service_ids: list[uuid.UUID]
) -> dict[uuid.UUID, OfferRange]:
    """The from-to range of each service across its active providers, one query.
    A service with no active provider has no entry (the caller uses its own values)."""
    if not service_ids:
        return {}
    rows = await session.execute(
        select(
            ProviderService.service_id,
            func.min(_price()),
            func.max(_price()),
            func.min(_duration()),
            func.max(_duration()),
        )
        .join(Service, Service.id == ProviderService.service_id)
        .join(
            Provider,
            (Provider.id == ProviderService.provider_id)
            & (Provider.organisation_id == Service.organisation_id),
        )
        .where(
            Provider.active.is_(True),
            ProviderService.service_id.in_(service_ids),
        )
        .group_by(ProviderService.service_id)
    )
    return {
        service_id: OfferRange(
            price_min_minor=int(price_min),
            price_max_minor=int(price_max),
            duration_min=int(duration_min),
            duration_max_min=int(duration_max),
        )
        for service_id, price_min, price_max, duration_min, duration_max in rows
    }
