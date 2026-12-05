"""Commerce organisation routes: /api/v1/commerce/org/... (ADR-0025 org zone).

Acts for the organisation in ``X-Barrels-Organisation`` and needs an
organisation-bound commerce key (see ``dependencies.py``). Writes that create
something take an ``Idempotency-Key`` (ADR-0026). Thin: validation in the
schemas, rules in ``service.py``.
"""

import uuid
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Path, Query, Response, status

from src import idempotency
from src.commerce import sales, schemas, service
from src.commerce.constants import (
    BARCODE_MAX_LENGTH,
    BARCODE_MIN_LENGTH,
    BARCODE_PATTERN,
    BaseUnit,
    Currency,
    SaleKind,
)
from src.commerce.dependencies import (
    CommerceCatalogueManager,
    CommerceCatalogueReader,
    CommerceSaleVoider,
    CommerceSeller,
    CommerceSettingsManager,
)
from src.commerce.models import Price, ProductUnit
from src.dependencies import SessionDep
from src.openapi_responses import AUTHENTICATED, BAD_REQUEST, CONFLICT, NOT_FOUND
from src.pagination import PaginatedResponse, PaginationDep
from src.utils.timezones import local_today

router = APIRouter(prefix="/commerce/org", tags=["commerce"])

READ_ERRORS = {**AUTHENTICATED, **NOT_FOUND}
WRITE_ERRORS = {**AUTHENTICATED, **BAD_REQUEST, **NOT_FOUND, **CONFLICT}


def _product_public(row: service.ProductRow) -> schemas.ProductPublic:
    price = row.current_price
    return schemas.ProductPublic(
        id=row.product.id,
        name=row.product.name,
        base_unit=BaseUnit(row.product.base_unit),
        current_price=None if price is None else _price_public(price),
        zero_rated=row.product.zero_rated,
        favourite_position=row.product.favourite_position,
        created_at=row.product.created_at,
    )


def _unit_public(unit: ProductUnit) -> schemas.ProductUnitPublic:
    return schemas.ProductUnitPublic(
        id=unit.id,
        product_id=unit.product_id,
        name=unit.name,
        units_per_unit=unit.units_per_unit,
        barcode=unit.barcode,
        created_at=unit.created_at,
    )


def _vat_public(settings: service.VatSettings) -> schemas.VatSettingsPublic:
    return schemas.VatSettingsPublic(
        vat_registered=settings.vat_registered,
        standard_rate_bp=settings.standard_rate_bp,
        vat_registration_number=settings.vat_registration_number,
    )


def _price_public(price: Price) -> schemas.PricePublic:
    return schemas.PricePublic(
        id=price.id,
        product_id=price.product_id,
        amount_minor=price.amount_minor,
        currency=Currency(price.currency),
        effective_from=price.effective_from,
        created_at=price.created_at,
    )


@router.get(
    "/products",
    response_model=PaginatedResponse[schemas.ProductPublic],
    status_code=status.HTTP_200_OK,
    summary="List products",
    description="The organisation's products by name, each with the price in force now.",
    operation_id="commerceOrgListProducts",
    responses=READ_ERRORS,
)
async def list_products(
    *, session: SessionDep, org: CommerceCatalogueReader, pagination: PaginationDep
) -> Any:
    rows, total = await service.list_products(
        session, organisation_id=org.organisation_id, page=pagination
    )
    return PaginatedResponse(
        data=[_product_public(row) for row in rows],
        count=total,
        page=pagination.page,
        size=pagination.size,
    )


@router.post(
    "/products",
    response_model=schemas.ProductPublic,
    status_code=status.HTTP_201_CREATED,
    summary="Create product",
    description="Adds a product to the organisation. Names are unique per organisation.",
    operation_id="commerceOrgCreateProduct",
    responses=WRITE_ERRORS,
)
async def create_product(
    *,
    session: SessionDep,
    response: Response,
    org: CommerceCatalogueManager,
    idempotency_key: idempotency.RequiredIdempotencyKey,
    payload: schemas.ProductCreate,
) -> Any:
    async def handler() -> idempotency.HandlerResult:
        row = await service.create_product(
            session,
            organisation_id=org.organisation_id,
            actor_id=org.user.id,
            payload=payload,
        )
        body = _product_public(row).model_dump(mode="json")
        return status.HTTP_201_CREATED, body

    result = await idempotency.run_idempotent(
        session,
        scope="commerce.product-create",
        organisation_id=org.organisation_id,
        key=idempotency_key,
        request_body=payload.model_dump(mode="json"),
        handler=handler,
    )
    await session.commit()
    response.status_code = result.status_code
    if result.replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result.body


@router.get(
    "/products/{product_id}",
    response_model=schemas.ProductPublic,
    status_code=status.HTTP_200_OK,
    summary="Get product",
    description="One product of the organisation with the price in force now.",
    operation_id="commerceOrgGetProduct",
    responses=READ_ERRORS,
)
async def get_product(
    *, session: SessionDep, org: CommerceCatalogueReader, product_id: uuid.UUID
) -> Any:
    row = await service.get_product(
        session, organisation_id=org.organisation_id, product_id=product_id
    )
    return _product_public(row)


@router.post(
    "/products/{product_id}/prices",
    response_model=schemas.PricePublic,
    status_code=status.HTTP_201_CREATED,
    summary="Add price",
    description=(
        "Starts a new price for a product from ``effective_from`` (default now). "
        "Earlier prices are kept as history; a second price at the same instant is refused."
    ),
    operation_id="commerceOrgAddPrice",
    responses=WRITE_ERRORS,
)
async def add_price(
    *,
    session: SessionDep,
    response: Response,
    org: CommerceCatalogueManager,
    product_id: uuid.UUID,
    idempotency_key: idempotency.RequiredIdempotencyKey,
    payload: schemas.PriceCreate,
) -> Any:
    async def handler() -> idempotency.HandlerResult:
        price = await service.add_price(
            session,
            organisation_id=org.organisation_id,
            actor_id=org.user.id,
            product_id=product_id,
            payload=payload,
        )
        return status.HTTP_201_CREATED, _price_public(price).model_dump(mode="json")

    result = await idempotency.run_idempotent(
        session,
        scope="commerce.price-add",
        organisation_id=org.organisation_id,
        key=idempotency_key,
        request_body={
            "product_id": str(product_id),
            **payload.model_dump(mode="json"),
        },
        handler=handler,
    )
    await session.commit()
    response.status_code = result.status_code
    if result.replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result.body


@router.get(
    "/products/{product_id}/prices",
    response_model=PaginatedResponse[schemas.PricePublic],
    status_code=status.HTTP_200_OK,
    summary="List prices",
    description="A product's price history, newest effective date first.",
    operation_id="commerceOrgListPrices",
    responses=READ_ERRORS,
)
async def list_prices(
    *,
    session: SessionDep,
    org: CommerceCatalogueReader,
    product_id: uuid.UUID,
    pagination: PaginationDep,
) -> Any:
    rows, total = await service.list_prices(
        session,
        organisation_id=org.organisation_id,
        product_id=product_id,
        page=pagination,
    )
    return PaginatedResponse(
        data=[_price_public(row) for row in rows],
        count=total,
        page=pagination.page,
        size=pagination.size,
    )


@router.patch(
    "/products/{product_id}",
    response_model=schemas.ProductPublic,
    status_code=status.HTTP_200_OK,
    summary="Update product",
    description="Sets whether the product is zero-rated (carries no VAT on a receipt).",
    operation_id="commerceOrgUpdateProduct",
    responses={**AUTHENTICATED, **NOT_FOUND},
)
async def update_product(
    *,
    session: SessionDep,
    org: CommerceCatalogueManager,
    product_id: uuid.UUID,
    payload: schemas.ProductUpdate,
) -> Any:
    row = await service.set_zero_rated(
        session,
        organisation_id=org.organisation_id,
        product_id=product_id,
        zero_rated=payload.zero_rated,
    )
    body = _product_public(row)
    await session.commit()
    return body


@router.put(
    "/products/{product_id}/favourite",
    response_model=schemas.ProductPublic,
    status_code=status.HTTP_200_OK,
    summary="Set favourite",
    description="Puts the product on the favourites grid at a position (1 is first).",
    operation_id="commerceOrgSetFavourite",
    responses={**AUTHENTICATED, **NOT_FOUND},
)
async def set_favourite(
    *,
    session: SessionDep,
    org: CommerceCatalogueManager,
    product_id: uuid.UUID,
    payload: schemas.FavouriteSet,
) -> Any:
    row = await service.set_favourite(
        session,
        organisation_id=org.organisation_id,
        product_id=product_id,
        position=payload.position,
    )
    body = _product_public(row)
    await session.commit()
    return body


@router.delete(
    "/products/{product_id}/favourite",
    response_model=schemas.ProductPublic,
    status_code=status.HTTP_200_OK,
    summary="Remove favourite",
    description="Takes the product off the favourites grid. The product is kept.",
    operation_id="commerceOrgRemoveFavourite",
    responses=READ_ERRORS,
)
async def remove_favourite(
    *, session: SessionDep, org: CommerceCatalogueManager, product_id: uuid.UUID
) -> Any:
    row = await service.set_favourite(
        session,
        organisation_id=org.organisation_id,
        product_id=product_id,
        position=None,
    )
    body = _product_public(row)
    await session.commit()
    return body


@router.get(
    "/favourites",
    response_model=PaginatedResponse[schemas.ProductPublic],
    status_code=status.HTTP_200_OK,
    summary="List favourites",
    description="The organisation's favourite products in grid order.",
    operation_id="commerceOrgListFavourites",
    responses=READ_ERRORS,
)
async def list_favourites(
    *, session: SessionDep, org: CommerceSeller, pagination: PaginationDep
) -> Any:
    rows, total = await service.list_favourites(
        session, organisation_id=org.organisation_id, page=pagination
    )
    return PaginatedResponse(
        data=[_product_public(row) for row in rows],
        count=total,
        page=pagination.page,
        size=pagination.size,
    )


@router.post(
    "/products/{product_id}/units",
    response_model=schemas.ProductUnitPublic,
    status_code=status.HTTP_201_CREATED,
    summary="Add unit",
    description=(
        "Adds a way of counting the product (for example a case of 24) with an "
        "optional barcode. The client ID makes a repeat safe: the same ID and body "
        "return the stored unit (200); a different body is refused (409 id_reused)."
    ),
    operation_id="commerceOrgAddUnit",
    responses={
        **WRITE_ERRORS,
        status.HTTP_200_OK: {
            "description": (
                "The client ID was already used with the same body: the stored unit "
                "is returned (replay)."
            )
        },
    },
)
async def add_unit(
    *,
    session: SessionDep,
    response: Response,
    org: CommerceCatalogueManager,
    product_id: uuid.UUID,
    idempotency_key: idempotency.RequiredIdempotencyKey,
    payload: schemas.ProductUnitCreate,
) -> Any:
    async def handler() -> idempotency.HandlerResult:
        unit, created = await service.create_unit(
            session,
            organisation_id=org.organisation_id,
            actor_id=org.user.id,
            product_id=product_id,
            payload=payload,
        )
        code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
        return code, _unit_public(unit).model_dump(mode="json")

    result = await idempotency.run_idempotent(
        session,
        scope="commerce.unit-add",
        organisation_id=org.organisation_id,
        key=idempotency_key,
        request_body={
            "product_id": str(product_id),
            **payload.model_dump(mode="json"),
        },
        handler=handler,
    )
    await session.commit()
    response.status_code = result.status_code
    if result.replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result.body


@router.get(
    "/products/{product_id}/units",
    response_model=PaginatedResponse[schemas.ProductUnitPublic],
    status_code=status.HTTP_200_OK,
    summary="List units",
    description="A product's units, smallest first.",
    operation_id="commerceOrgListUnits",
    responses=READ_ERRORS,
)
async def list_units(
    *,
    session: SessionDep,
    org: CommerceCatalogueReader,
    product_id: uuid.UUID,
    pagination: PaginationDep,
) -> Any:
    rows, total = await service.list_units(
        session,
        organisation_id=org.organisation_id,
        product_id=product_id,
        page=pagination,
    )
    return PaginatedResponse(
        data=[_unit_public(row) for row in rows],
        count=total,
        page=pagination.page,
        size=pagination.size,
    )


@router.get(
    "/barcodes/{barcode}",
    response_model=schemas.BarcodeLookupPublic,
    status_code=status.HTTP_200_OK,
    summary="Look up barcode",
    description="The product and unit that carry the barcode in this organisation.",
    operation_id="commerceOrgLookupBarcode",
    responses=READ_ERRORS,
)
async def lookup_barcode(
    *,
    session: SessionDep,
    org: CommerceSeller,
    barcode: Annotated[
        str,
        Path(
            min_length=BARCODE_MIN_LENGTH,
            max_length=BARCODE_MAX_LENGTH,
            pattern=BARCODE_PATTERN,
        ),
    ],
) -> Any:
    row, unit = await service.lookup_barcode(
        session, organisation_id=org.organisation_id, barcode=barcode
    )
    return schemas.BarcodeLookupPublic(
        product=_product_public(row), unit=_unit_public(unit)
    )


@router.get(
    "/settings",
    response_model=schemas.VatSettingsPublic,
    status_code=status.HTTP_200_OK,
    summary="Get commerce settings",
    description="VAT registration and standard rate. Off by default at 15%.",
    operation_id="commerceOrgGetSettings",
    responses=READ_ERRORS,
)
async def get_settings(*, session: SessionDep, org: CommerceSeller) -> Any:
    settings = await service.get_settings(session, organisation_id=org.organisation_id)
    return _vat_public(settings)


@router.put(
    "/settings",
    response_model=schemas.VatSettingsPublic,
    status_code=status.HTTP_200_OK,
    summary="Save commerce settings",
    description=(
        "Replaces the whole settings record: VAT registration, the standard rate "
        "(basis points) and the registration number. A full replacement, not a "
        "patch: an omitted standard rate resets to 1500 (15%), and an omitted "
        "registration number clears it. Receipts show VAT only while registered."
    ),
    operation_id="commerceOrgSaveSettings",
    responses={**AUTHENTICATED, **BAD_REQUEST},
)
async def save_settings(
    *,
    session: SessionDep,
    org: CommerceSettingsManager,
    payload: schemas.VatSettingsUpdate,
) -> Any:
    settings = await service.update_settings(
        session,
        organisation_id=org.organisation_id,
        actor_id=org.user.id,
        vat_registered=payload.vat_registered,
        standard_rate_bp=payload.standard_rate_bp,
        vat_registration_number=payload.vat_registration_number,
    )
    await session.commit()
    return _vat_public(settings)


def _receipt_public(receipt: sales.Receipt) -> schemas.SalePublic:
    sale = receipt.sale
    return schemas.SalePublic(
        id=sale.id,
        receipt_number=sale.receipt_number,
        kind=SaleKind(sale.kind),
        voids_sale_id=sale.voids_sale_id,
        voided_by_sale_id=receipt.voided_by_sale_id,
        currency=Currency(sale.currency),
        total_minor=sale.total_minor,
        vat_minor=sale.vat_minor,
        tendered_minor=sale.tendered_minor,
        change_minor=sale.change_minor,
        recorded_by=sale.created_by,
        void_reason=sale.void_reason,
        sold_at=sale.sold_at,
        lines=[
            schemas.SaleLinePublic(
                line_number=line.line_number,
                product_id=line.product_id,
                product_unit_id=line.product_unit_id,
                description=line.description,
                quantity=line.quantity,
                unit_price_minor=line.unit_price_minor,
                catalogue_price_minor=line.catalogue_price_minor,
                line_total_minor=line.line_total_minor,
                vat_rate_bp=line.vat_rate_bp,
                vat_minor=line.vat_minor,
            )
            for line in receipt.lines
        ],
    )


REPLAY_RESPONSE: dict[int | str, dict[str, Any]] = {
    status.HTTP_200_OK: {
        "description": (
            "The client ID was already used with the same body: the stored receipt "
            "is returned (replay)."
        )
    },
}


@router.post(
    "/sales",
    response_model=schemas.SalePublic,
    status_code=status.HTTP_201_CREATED,
    summary="Record sale",
    description=(
        "Records a completed cash sale and returns its receipt, numbered in the "
        "organisation's receipt sequence. The client ID makes a repeat safe: the "
        "same ID and body return the stored receipt (200); a different body is "
        "refused (409 id_reused). The cash given must cover the total, at most 10 "
        "million XCD. Each line's VAT rate must match the rate derived from the "
        "VAT settings (400 otherwise). Stock is not moved yet (#2515)."
    ),
    operation_id="commerceOrgCreateSale",
    responses={**WRITE_ERRORS, **REPLAY_RESPONSE},
)
async def create_sale(
    *,
    session: SessionDep,
    response: Response,
    org: CommerceSeller,
    idempotency_key: idempotency.RequiredIdempotencyKey,
    payload: schemas.SaleCreate,
) -> Any:
    async def handler() -> idempotency.HandlerResult:
        receipt, created = await sales.create_sale(
            session,
            organisation_id=org.organisation_id,
            actor_id=org.user.id,
            payload=payload,
        )
        code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
        return code, _receipt_public(receipt).model_dump(mode="json")

    result = await idempotency.run_idempotent(
        session,
        scope="commerce.sale-create",
        organisation_id=org.organisation_id,
        key=idempotency_key,
        request_body=payload.model_dump(mode="json"),
        handler=handler,
    )
    await session.commit()
    response.status_code = result.status_code
    if result.replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result.body


@router.get(
    "/sales",
    response_model=schemas.SaleDayPublic,
    status_code=status.HTTP_200_OK,
    summary="List a day's sales",
    description=(
        "The receipts of one Grenada calendar day (default today), newest first, "
        "with the day's net total: voids subtract."
    ),
    operation_id="commerceOrgListSales",
    responses={**AUTHENTICATED, **BAD_REQUEST},
)
async def list_sales(
    *,
    session: SessionDep,
    org: CommerceSeller,
    pagination: PaginationDep,
    day: Annotated[
        date | None,
        Query(alias="date", description="Grenada calendar day; default today."),
    ] = None,
) -> Any:
    result = await sales.list_day(
        session,
        organisation_id=org.organisation_id,
        day=day or local_today(),
        page=pagination,
    )
    return schemas.SaleDayPublic(
        date=result.day,
        sale_count=result.sale_count,
        void_count=result.void_count,
        total_minor=result.total_minor,
        vat_minor=result.vat_minor,
        data=[_receipt_public(receipt) for receipt in result.receipts],
        count=result.count,
        page=pagination.page,
        size=pagination.size,
    )


@router.get(
    "/sales/{sale_id}",
    response_model=schemas.SalePublic,
    status_code=status.HTTP_200_OK,
    summary="Get receipt",
    description="One sale or void of the organisation, with its lines.",
    operation_id="commerceOrgGetSale",
    responses=READ_ERRORS,
)
async def get_sale(
    *, session: SessionDep, org: CommerceSeller, sale_id: uuid.UUID
) -> Any:
    receipt = await sales.get_receipt(
        session, organisation_id=org.organisation_id, sale_id=sale_id
    )
    return _receipt_public(receipt)


@router.post(
    "/sales/{sale_id}/voids",
    response_model=schemas.SalePublic,
    status_code=status.HTTP_201_CREATED,
    summary="Void sale",
    description=(
        "Reverses a sale with a void: a new receipt with every line negated, "
        "handing back the sale total, with an optional short reason. The void is "
        "dated when it is made. The sale itself is never changed, and is voided at "
        "most once (409). A void cannot be voided. The client ID makes a repeat "
        "safe, as for a sale."
    ),
    operation_id="commerceOrgVoidSale",
    responses={**WRITE_ERRORS, **REPLAY_RESPONSE},
)
async def void_sale(
    *,
    session: SessionDep,
    response: Response,
    org: CommerceSaleVoider,
    sale_id: uuid.UUID,
    idempotency_key: idempotency.RequiredIdempotencyKey,
    payload: schemas.SaleVoidCreate,
) -> Any:
    async def handler() -> idempotency.HandlerResult:
        receipt, created = await sales.void_sale(
            session,
            organisation_id=org.organisation_id,
            actor_id=org.user.id,
            sale_id=sale_id,
            payload=payload,
        )
        code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
        return code, _receipt_public(receipt).model_dump(mode="json")

    result = await idempotency.run_idempotent(
        session,
        scope="commerce.sale-void",
        organisation_id=org.organisation_id,
        key=idempotency_key,
        request_body={"sale_id": str(sale_id), **payload.model_dump(mode="json")},
        handler=handler,
    )
    await session.commit()
    response.status_code = result.status_code
    if result.replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result.body
