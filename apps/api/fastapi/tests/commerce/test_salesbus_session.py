"""Salesbus app sessions on the commerce routes (ADR-0063, #2670).

A ``salesbus`` app session needs the Salesbus app role and an organisation entitled
to Salesbus as well as commerce. It reaches the picker, the product list and the
Salesbus routes; a Shop Keeper session reaches the first two but not the van routes.
"""

from datetime import timedelta
from uuid import uuid4

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.config import auth_settings
from src.auth.utils import create_access_token
from src.commerce.constants import APP_KEY
from src.main import app
from src.organisations import role_bundles
from src.organisations import service as org_service
from src.organisations.models import (
    MembershipGrant,
    MembershipRole,
    OrganisationApp,
)
from tests.commerce.salesbus_support import (
    ROUTES_URL,
    RUNS_URL,
    create_route,
    start_run,
    visit_body,
)
from tests.commerce.support import PRODUCTS_URL, entitled_org, org_headers
from tests.events.roles import user_with_role
from tests.organisations.support import make_org

ME_URL = "/api/v1/commerce/me/organisations"


def _headers(user, org_id: str | None = None, app: str | None = None) -> dict[str, str]:
    token = create_access_token(
        user.id,
        timedelta(minutes=auth_settings.ACCESS_TOKEN_EXPIRE_MINUTES),
        app=app,
    )
    headers = {"Authorization": f"Bearer {token}"}
    if org_id is not None:
        headers["X-Barrels-Organisation"] = org_id
    return headers


async def _entitled(db: AsyncSession, name: str, user, *apps: str):
    org = await make_org(db, name, members=((user, MembershipRole.OWNER),))
    for key in (APP_KEY, *apps):
        db.add(OrganisationApp(organisation_id=org.id, app_key=key, enabled=True))
    await db.commit()
    return org


async def test_salesbus_session_lists_only_organisations_entitled_to_salesbus(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "salesbus-member")
    both = await _entitled(db_async, "Vans Both", user, "salesbus")
    await _entitled(db_async, "Vans Commerce Only", user)

    resp = await async_client.get(ME_URL, headers=_headers(user, app="salesbus"))

    assert resp.status_code == 200, resp.text
    assert [row["id"] for row in resp.json()] == [both.id]


async def test_salesbus_session_reads_products_and_routes(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "salesbus-member")
    org = await _entitled(db_async, "Vans Reader", user, "salesbus")
    headers = _headers(user, org.id, app="salesbus")

    products = await async_client.get(PRODUCTS_URL, headers=headers)
    routes = await async_client.get(ROUTES_URL, headers=headers)

    assert products.status_code == 200, products.text
    assert routes.status_code == 200, routes.text


async def test_salesbus_session_is_refused_where_salesbus_is_not_entitled(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "salesbus-member")
    org = await _entitled(db_async, "Vans No App", user)

    resp = await async_client.get(
        ROUTES_URL, headers=_headers(user, org.id, app="salesbus")
    )

    assert resp.status_code == 403, resp.text


async def test_salesbus_session_without_the_app_role_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, None)
    org = await _entitled(db_async, "Vans No Role", user, "salesbus")

    resp = await async_client.get(
        ROUTES_URL, headers=_headers(user, org.id, app="salesbus")
    )

    assert resp.status_code == 401, resp.text


async def test_shopkeeper_session_cannot_reach_the_van_routes(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "shopkeeper-member")
    org = await _entitled(db_async, "Vans Shop", user, "shopkeeper", "salesbus")

    resp = await async_client.get(
        ROUTES_URL, headers=_headers(user, org.id, app="shopkeeper")
    )

    assert resp.status_code == 401, resp.text


# Default-deny per app and the driver role (security review of #2686) -------------

ORG = "/api/v1/commerce/org"
PRODUCT = "/api/v1/commerce/org/products/{product_id}"
ZERO = "00000000-0000-4000-8000-000000000001"

#: What a Salesbus app session may reach in the shop API: the picker and the
#: product, price and unit reads. Everything else is 401 for it.
SALESBUS_ALLOWED = {
    ("get", "/api/v1/commerce/me/organisations"),
    ("get", f"{ORG}/products"),
    ("get", PRODUCT),
    ("get", f"{PRODUCT}/prices"),
    ("get", f"{PRODUCT}/units"),
}


def _shop_operations() -> dict[tuple[str, str], dict | None]:
    from tests.commerce.test_tenancy import OPERATIONS

    return OPERATIONS


def _fill(path: str) -> str:
    return (
        path.replace("{product_id}", ZERO)
        .replace("{sale_id}", ZERO)
        .replace("{barcode}", "5000112637922")
    )


def _van_operations() -> list[tuple[str, str, dict | None]]:
    """Every Salesbus operation in the real OpenAPI document, so a new van route is
    covered by the shopkeeper-401 assertion without editing this file. Path
    parameters are filled with a zero id; a write sends an empty body, because the
    app check runs before the body is validated."""
    base = f"{ORG}/salesbus"
    found = []
    for path, item in app.openapi()["paths"].items():
        if not path.startswith(base):
            continue
        for method in item:
            if method in {"get", "post", "put", "patch", "delete"}:
                filled = path.replace("{run_id}", ZERO).replace("{route_id}", ZERO)
                found.append((method, filled, {} if method != "get" else None))
    assert len(found) >= 7
    return found


async def _call(client, method, path, headers, body):
    extra = {"Idempotency-Key": "k-" + uuid4().hex} if method == "post" else {}
    return await client.request(
        method.upper(), _fill(path), headers={**headers, **extra}, json=body
    )


async def test_salesbus_token_reaches_only_its_reads_in_the_shop_api(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "salesbus-member")
    org = await _entitled(db_async, "Vans Deny", user, "salesbus", "shopkeeper")
    headers = _headers(user, org.id, app="salesbus")
    seen_denied = 0
    for (method, path), body in _shop_operations().items():
        resp = await _call(async_client, method, path, headers, body)
        if (method, path) in SALESBUS_ALLOWED:
            assert resp.status_code in {200, 404}, (method, path, resp.text)
        else:
            assert resp.status_code == 401, (method, path, resp.status_code)
            seen_denied += 1
    assert seen_denied >= 10


async def test_shopkeeper_token_cannot_reach_any_van_route(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "shopkeeper-member")
    org = await _entitled(db_async, "Shop Deny", user, "shopkeeper", "salesbus")
    headers = _headers(user, org.id, app="shopkeeper")
    for method, path, body in _van_operations():
        resp = await _call(async_client, method, path, headers, body)
        assert resp.status_code == 401, (method, path, resp.status_code)


async def test_shopkeeper_token_still_reaches_the_till_and_catalogue(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "shopkeeper-member")
    org = await _entitled(db_async, "Shop Allow", user, "shopkeeper")
    headers = _headers(user, org.id, app="shopkeeper")
    for path in (f"{ORG}/products", f"{ORG}/settings", f"{ORG}/sales"):
        resp = await async_client.get(path, headers=headers)
        assert resp.status_code == 200, (path, resp.text)


# The driver role ---------------------------------------------------------------


async def _driver(db: AsyncSession, org, with_app_role: bool = False):
    user = await user_with_role(db, "salesbus-member" if with_app_role else None)
    membership = await org_service.add_member(
        db, organisation_id=org.id, user_id=user.id, role=MembershipRole.MEMBER
    )
    db.add(
        MembershipGrant(
            id=uuid4().hex,
            membership_id=membership.id,
            organisation_id=org.id,
            role_key="commerce-van-driver",
            granted_by=None,
        )
    )
    await db.commit()
    return user


async def test_the_driver_bundle_holds_only_what_a_driver_needs() -> None:
    keys = role_bundles.bundle_keys("commerce-van-driver")
    assert keys == {"commerce.vans.drive", "commerce.catalogue.read"}


async def test_a_driver_works_only_their_own_runs(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Driver Co")
    driver = await _driver(db_async, org)
    other = await _driver(db_async, org)
    office_route = await create_route(async_client, owner, org, name="Office run")
    mine_route = await create_route(async_client, owner, org, name="Mine")
    office_run = (await start_run(async_client, owner, org, office_route["id"])).json()

    # Routes and products are readable; today's run of a route someone else has
    # started is refused, not shown.
    assert (
        await async_client.get(ROUTES_URL, headers=org_headers(driver, org))
    ).status_code == 200
    assert (
        await async_client.get(PRODUCTS_URL, headers=org_headers(driver, org))
    ).status_code == 200
    taken = await start_run(async_client, driver, org, office_route["id"])
    assert taken.status_code == 409

    mine = await start_run(async_client, driver, org, mine_route["id"])
    assert mine.status_code == 201
    run = mine.json()
    assert run["driver_user_id"] == str(driver.id)
    stop_id = run["stops"][0]["id"]
    visit = await async_client.post(
        f"{RUNS_URL}/{run['id']}/visits",
        headers=org_headers(driver, org),
        json=visit_body(stop_id, [], cash_collected_minor=500),
    )
    assert visit.status_code == 201, visit.text
    for suffix in ("", "/visits", "/summary"):
        resp = await async_client.get(
            f"{RUNS_URL}/{run['id']}{suffix}", headers=org_headers(driver, org)
        )
        assert resp.status_code == 200, (suffix, resp.text)

    # The driver sees only their run; another driver and the owner's run are 404.
    listed = await async_client.get(RUNS_URL, headers=org_headers(driver, org))
    assert [row["id"] for row in listed.json()["data"]] == [run["id"]]
    for suffix in ("", "/visits", "/summary"):
        for user in (driver,):
            resp = await async_client.get(
                f"{RUNS_URL}/{office_run['id']}{suffix}",
                headers=org_headers(user, org),
            )
            assert resp.status_code == 404, suffix
        resp = await async_client.get(
            f"{RUNS_URL}/{run['id']}{suffix}", headers=org_headers(other, org)
        )
        assert resp.status_code == 404, suffix
    foreign_visit = await async_client.post(
        f"{RUNS_URL}/{office_run['id']}/visits",
        headers=org_headers(driver, org),
        json=visit_body(office_run["stops"][0]["id"], [], cash_collected_minor=1),
    )
    assert foreign_visit.status_code == 404

    # The office sees every run.
    office = await async_client.get(RUNS_URL, headers=org_headers(owner, org))
    assert office.json()["count"] == 2


async def test_a_driver_cannot_manage_sell_or_change_the_catalogue(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    _, org = await entitled_org(db_async, "Driver Limits")
    driver = await _driver(db_async, org)
    headers = org_headers(driver, org)
    denied = [
        ("post", f"{ORG}/salesbus/routes", {"name": "Z", "stops": [{"label": "A"}]}),
        ("post", f"{ORG}/products", {"name": "P", "base_unit": "each"}),
        ("put", f"{ORG}/settings", {"vat_registered": False}),
        ("get", f"{ORG}/settings", None),
        ("get", f"{ORG}/sales", None),
        ("post", f"{ORG}/sales/{ZERO}/voids", {"id": ZERO}),
        ("put", f"{ORG}/products/{ZERO}/favourite", {"position": 1}),
    ]
    for method, path, body in denied:
        resp = await _call(async_client, method, path, headers, body)
        assert resp.status_code == 403, (method, path, resp.status_code)


async def test_a_driver_signs_in_through_the_salesbus_app_and_works_a_run(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Driver App Co")
    db_async.add(
        OrganisationApp(organisation_id=org.id, app_key="salesbus", enabled=True)
    )
    await db_async.commit()
    driver = await _driver(db_async, org, with_app_role=True)
    route = await create_route(async_client, owner, org)
    headers = _headers(driver, org.id, app="salesbus")

    resp = await async_client.post(
        RUNS_URL, headers=headers, json={"route_id": route["id"]}
    )

    assert resp.status_code == 201, resp.text
    assert (await async_client.get(PRODUCTS_URL, headers=headers)).status_code == 200
    assert (
        await async_client.post(
            f"{ORG}/sales", headers=headers, json={"id": ZERO, "lines": []}
        )
    ).status_code == 401


async def test_a_member_without_a_grant_has_no_van_access(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    _, org = await entitled_org(db_async, "No Grant Co")
    user = await user_with_role(db_async, None)
    await org_service.add_member(
        db_async, organisation_id=org.id, user_id=user.id, role=MembershipRole.MEMBER
    )
    resp = await async_client.get(ROUTES_URL, headers=org_headers(user, org))
    assert resp.status_code in {403, 404}
