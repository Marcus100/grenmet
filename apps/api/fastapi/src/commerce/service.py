"""Commerce business logic: products and price history (ADR-0063, slice 0).

Every function takes the organisation as a required argument and filters on it
in SQL. Functions flush and never commit; the router owns the transaction.
Current prices are chosen in SQL (``DISTINCT ON``), never by loading the history.
"""

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import cast

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased
from sqlalchemy.orm.util import AliasedClass

from src.commerce import schemas
from src.commerce.constants import APP_KEY, DEFAULT_STANDARD_RATE_BP, Currency
from src.commerce.exceptions import (
    BarcodeNotFoundError,
    BarcodeTakenError,
    ClientIdReusedError,
    PriceEffectiveFromTakenError,
    ProductNameTakenError,
    ProductNotFoundError,
)
from src.commerce.models import OrganisationSettings, Price, Product, ProductUnit
from src.organisations.models import (
    Membership,
    MembershipStatus,
    OrganisationApp,
    OrganisationStatus,
    PlatformOrganisation,
)
from src.pagination import PaginationParams
from src.utils.datetime import utc_now

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class VatSettings:
    vat_registered: bool
    standard_rate_bp: int
    vat_registration_number: str | None


#: What an organisation has before it saves its settings: VAT off, 15%.
DEFAULT_VAT_SETTINGS = VatSettings(
    vat_registered=False,
    standard_rate_bp=DEFAULT_STANDARD_RATE_BP,
    vat_registration_number=None,
)


@dataclass(frozen=True)
class ProductRow:
    """A product with the price in force now (``None`` when it has none yet)."""

    product: Product
    current_price: Price | None


def _current_price(organisation_id: str, now: datetime) -> AliasedClass[Price]:
    """One price per product: the latest ``effective_from`` at or before ``now``."""
    latest = (
        select(Price)
        .where(Price.organisation_id == organisation_id, Price.effective_from <= now)
        .distinct(Price.product_id)
        .order_by(Price.product_id, Price.effective_from.desc())
        .subquery()
    )
    return cast(AliasedClass[Price], aliased(Price, latest))


def _naive_utc(value: datetime | None) -> datetime:
    if value is None:
        return utc_now()
    if value.tzinfo is None:
        return value
    return value.astimezone(UTC).replace(tzinfo=None)


async def list_products(
    session: AsyncSession, *, organisation_id: str, page: PaginationParams
) -> tuple[list[ProductRow], int]:
    now = utc_now()
    current = _current_price(organisation_id, now)
    total = await session.scalar(
        select(func.count())
        .select_from(Product)
        .where(Product.organisation_id == organisation_id)
    )
    result = await session.execute(
        select(Product, current)
        .outerjoin(current, current.product_id == Product.id)
        .where(Product.organisation_id == organisation_id)
        .order_by(Product.name, Product.id)
        .offset(page.skip)
        .limit(page.limit)
    )
    rows = [ProductRow(product=p, current_price=c) for p, c in result.all()]
    return rows, int(total or 0)


async def get_product(
    session: AsyncSession, *, organisation_id: str, product_id: uuid.UUID
) -> ProductRow:
    current = _current_price(organisation_id, utc_now())
    result = await session.execute(
        select(Product, current)
        .outerjoin(current, current.product_id == Product.id)
        .where(Product.id == product_id, Product.organisation_id == organisation_id)
    )
    row = result.first()
    if row is None:
        raise ProductNotFoundError()
    product, price = row
    return ProductRow(product=product, current_price=price)


async def create_product(
    session: AsyncSession,
    *,
    organisation_id: str,
    actor_id: uuid.UUID,
    payload: schemas.ProductCreate,
) -> ProductRow:
    product = Product(
        organisation_id=organisation_id,
        name=payload.name,
        base_unit=payload.base_unit.value,
        created_by=actor_id,
        created_at=utc_now(),
    )
    try:
        async with session.begin_nested():
            session.add(product)
            await session.flush()
    except IntegrityError as exc:
        raise ProductNameTakenError() from exc
    logger.info(
        "Commerce product created",
        extra={"organisation_id": organisation_id, "user_id": str(actor_id)},
    )
    return ProductRow(product=product, current_price=None)


async def add_price(
    session: AsyncSession,
    *,
    organisation_id: str,
    actor_id: uuid.UUID,
    product_id: uuid.UUID,
    payload: schemas.PriceCreate,
) -> Price:
    await get_product(session, organisation_id=organisation_id, product_id=product_id)
    price = Price(
        organisation_id=organisation_id,
        product_id=product_id,
        amount_minor=payload.amount_minor,
        currency=Currency(payload.currency).value,
        effective_from=_naive_utc(payload.effective_from),
        created_by=actor_id,
        created_at=utc_now(),
    )
    try:
        async with session.begin_nested():
            session.add(price)
            await session.flush()
    except IntegrityError as exc:
        raise PriceEffectiveFromTakenError() from exc
    logger.info(
        "Commerce price added",
        extra={"organisation_id": organisation_id, "user_id": str(actor_id)},
    )
    return price


async def list_prices(
    session: AsyncSession,
    *,
    organisation_id: str,
    product_id: uuid.UUID,
    page: PaginationParams,
) -> tuple[list[Price], int]:
    await get_product(session, organisation_id=organisation_id, product_id=product_id)
    total = await session.scalar(
        select(func.count())
        .select_from(Price)
        .where(Price.organisation_id == organisation_id, Price.product_id == product_id)
    )
    result = await session.scalars(
        select(Price)
        .where(Price.organisation_id == organisation_id, Price.product_id == product_id)
        .order_by(Price.effective_from.desc(), Price.id)
        .offset(page.skip)
        .limit(page.limit)
    )
    return list(result.all()), int(total or 0)


async def list_my_organisations(
    session: AsyncSession, user_id: uuid.UUID, *, app_key: str | None
) -> list[tuple[PlatformOrganisation, str]]:
    """The organisations the user is an active member of, entitled to commerce, with
    the user's role. ``app_key`` (a Shop Keeper app session) also requires the
    organisation to be entitled to that app. Filtered in SQL, sorted by name."""
    query = (
        select(PlatformOrganisation, Membership.role)
        .join(Membership, Membership.organisation_id == PlatformOrganisation.id)
        .join(
            OrganisationApp,
            (OrganisationApp.organisation_id == PlatformOrganisation.id)
            & (OrganisationApp.app_key == APP_KEY)
            & OrganisationApp.enabled.is_(True),
        )
        .where(
            Membership.user_id == user_id,
            Membership.status == MembershipStatus.ACTIVE.value,
            PlatformOrganisation.status == OrganisationStatus.ACTIVE.value,
        )
    )
    if app_key is not None:
        app_entitlement = aliased(OrganisationApp)
        query = query.join(
            app_entitlement,
            (app_entitlement.organisation_id == PlatformOrganisation.id)
            & (app_entitlement.app_key == app_key)
            & app_entitlement.enabled.is_(True),
        )
    rows = await session.execute(
        query.order_by(PlatformOrganisation.name, PlatformOrganisation.id)
    )
    return [(organisation, role) for organisation, role in rows.all()]


async def set_zero_rated(
    session: AsyncSession,
    *,
    organisation_id: str,
    product_id: uuid.UUID,
    zero_rated: bool,
) -> ProductRow:
    row = await get_product(
        session, organisation_id=organisation_id, product_id=product_id
    )
    row.product.zero_rated = zero_rated
    await session.flush()
    return row


async def set_favourite(
    session: AsyncSession,
    *,
    organisation_id: str,
    product_id: uuid.UUID,
    position: int | None,
) -> ProductRow:
    """Sets a favourite position, or clears it when ``position`` is ``None``."""
    row = await get_product(
        session, organisation_id=organisation_id, product_id=product_id
    )
    row.product.favourite_position = position
    await session.flush()
    return row


async def list_favourites(
    session: AsyncSession, *, organisation_id: str, page: PaginationParams
) -> tuple[list[ProductRow], int]:
    current = _current_price(organisation_id, utc_now())
    favourite = (
        Product.organisation_id == organisation_id,
        Product.favourite_position.is_not(None),
    )
    total = await session.scalar(
        select(func.count()).select_from(Product).where(*favourite)
    )
    result = await session.execute(
        select(Product, current)
        .outerjoin(current, current.product_id == Product.id)
        .where(*favourite)
        .order_by(Product.favourite_position, Product.name, Product.id)
        .offset(page.skip)
        .limit(page.limit)
    )
    rows = [ProductRow(product=p, current_price=c) for p, c in result.all()]
    return rows, int(total or 0)


#: Constraint names the unit insert can violate (SQLAlchemy naming convention).
UNIT_ID_CONSTRAINT = "product_unit_pkey"
UNIT_BARCODE_CONSTRAINT = "product_unit_organisation_id_key"
UNIT_PRODUCT_CONSTRAINT = "product_unit_product_id_fkey"


def _constraint_name(exc: IntegrityError) -> str | None:
    """The violated constraint, from the driver's error (asyncpg ``constraint_name``)."""
    cause = exc.orig.__cause__ if exc.orig is not None else None
    name = getattr(cause, "constraint_name", None)
    return name if isinstance(name, str) else None


async def _product_exists(
    session: AsyncSession, *, organisation_id: str, product_id: uuid.UUID
) -> bool:
    found = await session.scalar(
        select(Product.id).where(
            Product.id == product_id, Product.organisation_id == organisation_id
        )
    )
    return found is not None


def _same_unit(
    unit: ProductUnit, product_id: uuid.UUID, payload: schemas.ProductUnitCreate
) -> bool:
    return (
        unit.product_id == product_id
        and unit.name == payload.name
        and unit.units_per_unit == payload.units_per_unit
        and unit.barcode == payload.barcode
    )


async def _barcode_taken(
    session: AsyncSession, *, organisation_id: str, barcode: str
) -> bool:
    found = await session.scalar(
        select(ProductUnit.id).where(
            ProductUnit.organisation_id == organisation_id,
            ProductUnit.barcode == barcode,
        )
    )
    return found is not None


async def create_unit(
    session: AsyncSession,
    *,
    organisation_id: str,
    actor_id: uuid.UUID,
    product_id: uuid.UUID,
    payload: schemas.ProductUnitCreate,
) -> tuple[ProductUnit, bool]:
    """Adds a unit. Returns ``(unit, created)``; ``created`` is False on a repeat.

    A repeat of the client ID with the same body returns the stored unit. A
    different body, or an ID that belongs to another organisation, is refused
    with ``id_reused`` without saying which.
    """
    await get_product(session, organisation_id=organisation_id, product_id=product_id)
    existing = await session.scalar(
        select(ProductUnit).where(
            ProductUnit.id == payload.id,
            ProductUnit.organisation_id == organisation_id,
        )
    )
    if existing is not None:
        if _same_unit(existing, product_id, payload):
            return existing, False
        raise ClientIdReusedError()
    if payload.barcode is not None and await _barcode_taken(
        session, organisation_id=organisation_id, barcode=payload.barcode
    ):
        raise BarcodeTakenError()
    unit = ProductUnit(
        id=payload.id,
        organisation_id=organisation_id,
        product_id=product_id,
        name=payload.name,
        units_per_unit=payload.units_per_unit,
        barcode=payload.barcode,
        created_by=actor_id,
        created_at=utc_now(),
    )
    try:
        async with session.begin_nested():
            session.add(unit)
            await session.flush()
    except IntegrityError as exc:
        constraint = _constraint_name(exc)
        if constraint == UNIT_ID_CONSTRAINT:
            # The client ID is the global primary key: it exists, somewhere.
            raise ClientIdReusedError() from exc
        if constraint == UNIT_BARCODE_CONSTRAINT:
            raise BarcodeTakenError() from exc
        if constraint == UNIT_PRODUCT_CONSTRAINT or not await _product_exists(
            session, organisation_id=organisation_id, product_id=product_id
        ):
            # The product was removed between the check and the insert.
            raise ProductNotFoundError() from exc
        raise
    logger.info(
        "Commerce unit added",
        extra={"organisation_id": organisation_id, "user_id": str(actor_id)},
    )
    return unit, True


async def list_units(
    session: AsyncSession,
    *,
    organisation_id: str,
    product_id: uuid.UUID,
    page: PaginationParams,
) -> tuple[list[ProductUnit], int]:
    await get_product(session, organisation_id=organisation_id, product_id=product_id)
    scope = (
        ProductUnit.organisation_id == organisation_id,
        ProductUnit.product_id == product_id,
    )
    total = await session.scalar(
        select(func.count()).select_from(ProductUnit).where(*scope)
    )
    result = await session.scalars(
        select(ProductUnit)
        .where(*scope)
        .order_by(ProductUnit.units_per_unit, ProductUnit.name, ProductUnit.id)
        .offset(page.skip)
        .limit(page.limit)
    )
    return list(result.all()), int(total or 0)


async def lookup_barcode(
    session: AsyncSession, *, organisation_id: str, barcode: str
) -> tuple[ProductRow, ProductUnit]:
    """The product and unit that carry ``barcode`` in this organisation."""
    current = _current_price(organisation_id, utc_now())
    result = await session.execute(
        select(ProductUnit, Product, current)
        .join(Product, Product.id == ProductUnit.product_id)
        .outerjoin(current, current.product_id == Product.id)
        .where(
            ProductUnit.organisation_id == organisation_id,
            ProductUnit.barcode == barcode,
            Product.organisation_id == organisation_id,
        )
    )
    row = result.first()
    if row is None:
        raise BarcodeNotFoundError()
    unit, product, price = row
    return ProductRow(product=product, current_price=price), unit


async def get_settings(session: AsyncSession, *, organisation_id: str) -> VatSettings:
    row = await session.get(OrganisationSettings, organisation_id)
    if row is None:
        return DEFAULT_VAT_SETTINGS
    return VatSettings(
        vat_registered=row.vat_registered,
        standard_rate_bp=row.standard_rate_bp,
        vat_registration_number=row.vat_registration_number,
    )


async def update_settings(
    session: AsyncSession,
    *,
    organisation_id: str,
    actor_id: uuid.UUID,
    vat_registered: bool,
    standard_rate_bp: int,
    vat_registration_number: str | None,
) -> VatSettings:
    """Saves the organisation's settings (an upsert keyed by organisation)."""
    now = utc_now()
    values = {
        "vat_registered": vat_registered,
        "standard_rate_bp": standard_rate_bp,
        "vat_registration_number": vat_registration_number,
        "updated_at": now,
        "updated_by": actor_id,
    }
    statement = pg_insert(OrganisationSettings).values(
        organisation_id=organisation_id, **values
    )
    statement = statement.on_conflict_do_update(
        index_elements=[OrganisationSettings.organisation_id],
        set_={key: statement.excluded[key] for key in values},
    )
    await session.execute(statement)
    logger.info(
        "Commerce settings saved",
        extra={"organisation_id": organisation_id, "user_id": str(actor_id)},
    )
    return VatSettings(
        vat_registered=vat_registered,
        standard_rate_bp=standard_rate_bp,
        vat_registration_number=vat_registration_number,
    )
