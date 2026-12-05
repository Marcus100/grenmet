"""Cross-user and cross-organisation access matrix (issue #2344).

Every ``me`` and ``org`` zone route (ADR-0025) with a path parameter in the
domains below is either a generated case or listed in ``ALLOWED`` with a reason.
A generated case creates a record that belongs to user or organisation A, then:

- calls the route as B (another person, or the owner of organisation B acting for
  B): the answer must be 403 or 404, never a success;
- for ``org`` routes, calls it as B naming A's organisation in the header (B is not
  a member): again 403 or 404;
- calls it as A (the control): the answer must not be 401, 403 or 404, so the
  record exists and the request is well formed, and B's refusal is meaningful.

B is called first, so a write that A's control makes cannot hide a leak. A new
route in these domains fails ``test_every_route_is_covered`` until it has a case
or an allowlist entry. Never allowlist a route to make the matrix pass.
"""

import re
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any, Literal

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.routing import APIRoute, iter_route_contexts
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import service as auth_service
from src.auth.config import auth_settings
from src.auth.models import User
from src.auth.utils import create_access_token
from src.bookings.models import (
    AvailabilityException,
    BookingExceptionKind,
    BusinessClosure,
    ExternalCalendarFeed,
    GalleryPhoto,
    WaitlistEntry,
)
from src.commerce.constants import APP_KEY as COMMERCE_APP
from src.config import settings
from src.contacts import service as contacts_service
from src.events import dependencies as events_deps
from src.feature_flags import service as flags
from src.feature_flags.models import FeatureFlag
from src.main import app
from src.organisations import service as org_service
from src.organisations.config import organisations_settings
from src.organisations.models import MembershipRole, OrganisationApp
from src.rate_limit import limiter
from src.rewards import gamification, social
from src.rewards import service as rewards_service
from src.rewards.config import rewards_settings
from src.rewards.models_gamification import CheckIn, Trail
from src.rewards.models_social import Challenge, ChallengeMetric, Gift
from src.rewards.schemas import ProgramCreate
from src.utils.datetime import utc_now
from src.webhooks_out import delivery, ssrf
from tests.bookings.test_bookings_api import _booking, _configure
from tests.events import conftest as events_conftest
from tests.events.support import OVERRIDDEN, SessionFactory
from tests.events.test_paid_orders import _order, _shop, _tickets, make_user
from tests.factories import assign_role, make_role_with_permission
from tests.factories import make_user as make_db_user
from tests.hr import payroll_setup
from tests.organisations.support import headers_for, make_org

events_db = events_conftest.events_db

API = settings.API_V1_STR
ZONES = ("me", "org")
REFUSED = {403, 404}
#: Entitlements both organisations hold, so B is refused for the record, not the app.
APPS = ("bookings", "payments", "contacts", "rewards", "events", "webhooks")
#: Domains with ``me``/``org`` routes the matrix does not walk yet, and why. Every
#: other domain is walked, so a new domain fails ``test_every_route_is_covered``
#: until it has cases or an entry here (#2381). Shrink this; never grow it to pass.
PENDING_DOMAINS: dict[str, str] = {
    "auth": "#2381 next slice: the caller's own sessions and security records",
    "cases": "#2381 next slice: programme-scoped case records",
    "incidents": "#2381 next slice",
    "opslog": "#2381 next slice",
    "printix": "#2381 next slice",
    "profile-images": "#2381 next slice: the parameter is a user id",
}
#: The pinned pending set: changing ``PENDING_DOMAINS`` needs an edit here as well.
EXPECTED_PENDING = frozenset(
    {"auth", "cases", "incidents", "opslog", "printix", "profile-images"}
)

Params = dict[str, str]
Auth = Literal["org", "account", "events", "hr"]


@dataclass
class Tenant:
    """One side of the matrix: an organisation, its owner and a plain person."""

    org_id: str
    owner: User
    person: User
    #: The person's app session (Events, HR self-service), set by the factory.
    app_headers: dict[str, str] = field(default_factory=dict)


@dataclass
class World:
    db: AsyncSession
    client: httpx.AsyncClient
    events: SessionFactory
    monkeypatch: pytest.MonkeyPatch
    a: Tenant
    b: Tenant


Factory = Callable[[World], Awaitable[Params]]


@dataclass(frozen=True)
class Case:
    method: str
    path: str  # relative to the API prefix
    make: Factory
    body: dict[str, Any] | Callable[[Params], dict[str, Any]] | None = None
    auth: Auth = "org"
    #: False only where the owner's own call would reach the network.
    control: bool = True
    #: False where A's own call is refused for a business reason (a state
    #: conflict or rule), not for access: the control then only rules out
    #: 401, 403, 404 and 5xx instead of requiring a 2xx.
    control_ok: bool = True


#: (method, path) of in-scope routes the matrix does not generate, and why.
ALLOWED: dict[tuple[str, str], str] = {
    (
        "GET",
        "/bookings/me/businesses/{slug}/choices",
    ): "the slug names a public business page; the answer is the caller's own "
    "choices there, never another person's",
    (
        "PUT",
        "/payments/org/merchant-accounts/{provider}",
    ): "the parameter is a provider name (stripe, wipay), not a record; the route "
    "only writes the header organisation's own account",
    (
        "GET",
        "/rewards/me/leaderboards/{scope_kind}/{scope_id}",
    ): "a board scope (an organisation or trail) is open to anyone; it lists only "
    "people who opted in, under aliases (tests/rewards/test_social.py)",
    (
        "PUT",
        "/rewards/me/leaderboard-opt-ins/{scope_kind}/{scope_id}",
    ): "joins a public board scope; it writes only the caller's own opt-in",
    (
        "DELETE",
        "/rewards/me/leaderboard-opt-ins/{scope_kind}/{scope_id}",
    ): "withdraws only the caller's own opt-in from a public board scope",
}


# --- tenants and headers -------------------------------------------------------------


async def _tenant(db: AsyncSession, label: str) -> Tenant:
    owner = await make_user(db)
    person = await make_user(db)
    org = await make_org(
        db,
        f"{label} {uuid.uuid4().hex[:6]}",
        members=((owner, MembershipRole.OWNER),),
        apps=APPS,
    )
    return Tenant(org_id=org.id, owner=owner, person=person)


async def _events_sessions(w: World) -> None:
    """Live Events app sessions for both people (``app.events.access`` plus a
    session row, as the Events app's own sign-in creates)."""
    role, _ = await make_role_with_permission(w.db, "app.events.access")
    for tenant in (w.a, w.b):
        user = await w.db.get(User, tenant.person.id)
        assert user is not None
        await assign_role(w.db, user=user, role=role)
        row, _ = await auth_service.create_session(
            session=w.db, user=user, app_name="events", enforce_approval=False
        )
        token = create_access_token(
            user.id,
            timedelta(minutes=auth_settings.ACCESS_TOKEN_EXPIRE_MINUTES),
            app="events",
            session_id=str(row.id),
        )
        tenant.app_headers = {"Authorization": f"Bearer {token}"}
    await w.db.commit()


def _headers(tenant: Tenant, auth: Auth, org_id: str | None = None) -> dict[str, str]:
    key = {"Idempotency-Key": f"matrix-{uuid.uuid4().hex}"}
    if auth == "org":
        return headers_for(tenant.owner, org_id or tenant.org_id) | key
    if auth in {"events", "hr"}:
        return tenant.app_headers | key
    return headers_for(tenant.person) | key


# --- factories: each makes A's record and returns the path parameters ---------------


async def _bookings_setup(w: World) -> tuple[str, str]:
    return await _configure(
        w.client, w.a.owner, w.a.org_id, f"matrix-{uuid.uuid4().hex[:8]}"
    )


async def bookings_service(w: World) -> Params:
    service_id, _ = await _bookings_setup(w)
    return {"service_id": service_id}


async def bookings_provider(w: World) -> Params:
    _, provider_id = await _bookings_setup(w)
    return {"provider_id": provider_id}


async def bookings_offer(w: World) -> Params:
    service_id, provider_id = await _bookings_setup(w)
    return {"provider_id": provider_id, "service_id": service_id}


async def bookings_booking(w: World) -> Params:
    service_id, provider_id = await _bookings_setup(w)
    booking = await _booking(
        w.db,
        org_id=w.a.org_id,
        service_id=service_id,
        provider_id=provider_id,
        starts_at=utc_now().replace(microsecond=0) + timedelta(days=7),
    )
    return {"booking_id": str(booking.id), "customer_id": str(booking.customer_id)}


async def bookings_exception(w: World) -> Params:
    _, provider_id = await _bookings_setup(w)
    start = utc_now().replace(microsecond=0) + timedelta(days=3)
    row = AvailabilityException(
        provider_id=uuid.UUID(provider_id),
        kind=BookingExceptionKind.TIME_OFF.value,
        starts_at=start,
        ends_at=start + timedelta(hours=2),
    )
    w.db.add(row)
    await w.db.commit()
    return {"exception_id": str(row.id)}


async def bookings_closure(w: World) -> Params:
    today = date.today()
    row = BusinessClosure(
        organisation_id=w.a.org_id,
        starts_on=today + timedelta(days=10),
        ends_on=today + timedelta(days=11),
    )
    w.db.add(row)
    await w.db.commit()
    return {"closure_id": str(row.id)}


async def bookings_feed(w: World) -> Params:
    _, provider_id = await _bookings_setup(w)
    row = ExternalCalendarFeed(
        organisation_id=w.a.org_id,
        provider_id=uuid.UUID(provider_id),
        url="https://calendar.example.com/matrix.ics",
    )
    w.db.add(row)
    await w.db.commit()
    return {"feed_id": str(row.id)}


async def bookings_photo(w: World) -> Params:
    row = GalleryPhoto(organisation_id=w.a.org_id, file_id=uuid.uuid4())
    w.db.add(row)
    await w.db.commit()
    return {"photo_id": str(row.id)}


async def bookings_waitlist(w: World) -> Params:
    service_id, _ = await _bookings_setup(w)
    contact = await contacts_service.create_without_email(
        w.db, w.a.org_id, name="Waiting client", source="test"
    )
    wanted = date.today() + timedelta(days=5)
    row = WaitlistEntry(
        organisation_id=w.a.org_id,
        service_id=uuid.UUID(service_id),
        contact_id=contact.id,
        wanted_on=wanted,
        window_from=0,
        window_to=1440,
        expires_at=utc_now() + timedelta(days=6),
    )
    w.db.add(row)
    await w.db.commit()
    return {"entry_id": str(row.id)}


async def _contact(w: World) -> str:
    contact = await contacts_service.upsert_contact(
        w.db,
        w.a.org_id,
        email=f"matrix-{uuid.uuid4().hex[:8]}@example.com",
        name="Matrix person",
        source="test",
    )
    await w.db.commit()
    return contact.id


async def contacts_contact(w: World) -> Params:
    return {"contact_id": await _contact(w), "drop_contact_id": await _contact(w)}


async def events_listing(w: World) -> Params:
    shop = await _shop(w.db, w.events, apps=APPS)
    _use_tenant_org(w, shop)
    return {"listing_id": str(shop.listing_id)}


async def events_order(w: World) -> Params:
    shop = await _shop(w.db, w.events, apps=APPS)
    _use_tenant_org(w, shop)
    response = await _order(w.a.person, shop, 1)
    assert response.status_code == 201, response.text
    _clear_events_overrides()
    await _events_sessions(w)
    return {"order_id": response.json()["id"], "listing_id": str(shop.listing_id)}


async def events_ticket(w: World) -> Params:
    params = await events_order(w)
    order_id = params["order_id"]
    paid = await w.client.post(
        f"{API}/events/org/orders/{order_id}/manual-payments",
        headers=_headers(w.a, "org"),
        json={"method": "cash"},
    )
    assert paid.status_code == 201, paid.text
    tickets = await _tickets(w.events, order_id)
    assert tickets, "the paid order issued no ticket"
    return {**params, "ticket_id": str(tickets[0].id)}


def _use_tenant_org(w: World, shop: Any) -> None:
    """``_shop`` makes its own organisation and owner: A becomes that organisation."""
    w.a.org_id = shop.organisation_id
    w.a.owner = shop.owner


def _clear_events_overrides() -> None:
    """``_order`` acts as the buyer through dependency overrides; drop them so the
    matrix calls use real tokens. ``events_db`` keeps its session override."""
    for dependency in OVERRIDDEN:
        if dependency is not events_deps.get_session:
            app.dependency_overrides.pop(dependency, None)


async def payments_intent(w: World) -> Params:
    response = await w.client.post(
        f"{API}/payments/org/intents",
        headers=_headers(w.a, "org"),
        json={
            "amount_minor": 5000,
            "source_type": "shop.sale",
            "source_id": f"matrix-{uuid.uuid4().hex[:8]}",
            "idempotency_key": uuid.uuid4().hex,
        },
    )
    assert response.status_code == 201, response.text
    return {"intent_id": response.json()["intent"]["id"]}


async def _program(w: World) -> Any:
    program = await rewards_service.create_program(
        w.db,
        organisation_id=w.a.org_id,
        actor=w.a.owner,
        payload=ProgramCreate(
            name="Matrix card", stamps_required=1, reward_description="A treat"
        ),
    )
    await w.db.commit()
    return program


async def rewards_program(w: World) -> Params:
    return {"program_id": str((await _program(w)).id)}


async def rewards_redemption(w: World) -> Params:
    program = await _program(w)
    await rewards_service.earn_for_source(
        w.db,
        account_id=w.a.person.id,
        organisation_id=w.a.org_id,
        source_type=rewards_service.EVENTS_ADMISSION,
        source_id=f"matrix-{uuid.uuid4().hex[:8]}",
    )
    entry, _ = await rewards_service.request_redemption(
        w.db, account=w.a.person, program_id=program.id
    )
    await w.db.commit()
    return {"redemption_id": str(entry.id)}


async def rewards_trail(w: World) -> Params:
    trail = Trail(organisation_id=w.a.org_id, name="Matrix trail", status="draft")
    w.db.add(trail)
    await w.db.commit()
    return {"trail_id": str(trail.id)}


def _secret_keys(w: World) -> None:
    keys = [Fernet.generate_key().decode()]
    w.monkeypatch.setattr(organisations_settings, "ORG_SECRET_ENCRYPTION_KEYS", keys)


async def _venue(w: World) -> Any:
    _secret_keys(w)
    venue = await gamification.create_venue(
        w.db, organisation_id=w.a.org_id, name="Matrix venue"
    )
    await w.db.commit()
    return venue


async def rewards_venue(w: World) -> Params:
    return {"venue_id": str((await _venue(w)).id)}


async def _flags_on(w: World, *keys: str) -> None:
    for key in keys:
        w.db.add(FeatureFlag(key=key, enabled=True, audience={"everyone": True}))
    await w.db.commit()
    flags.clear_cache()


async def rewards_challenge(w: World) -> Params:
    await _flags_on(w, social.FLAG_CHALLENGES)
    now = utc_now().replace(tzinfo=None)
    challenge = Challenge(
        organisation_id=w.a.org_id,
        name="Matrix challenge",
        metric=ChallengeMetric.VENUE_CHECK_INS.value,
        target_total=3,
        starts_at=now - timedelta(days=1),
        ends_at=now + timedelta(days=7),
    )
    w.db.add(challenge)
    await w.db.commit()
    return {"challenge_id": str(challenge.id)}


async def rewards_gift(w: World) -> Params:
    """A's person gives B's person a stamp: even the recipient cannot take it back."""
    await _flags_on(w, social.FLAG_GIFTING)
    w.monkeypatch.setattr(rewards_settings, "GIFTING_ENABLED", True)
    venue = await _venue(w)
    visit = CheckIn(
        user_id=w.a.person.id,
        venue_id=venue.id,
        local_date=gamification.local_today(),
    )
    w.db.add(visit)
    await w.db.flush()
    gift = Gift(
        from_user_id=w.a.person.id,
        to_user_id=w.b.person.id,
        check_in_id=visit.id,
        venue_id=venue.id,
    )
    w.db.add(gift)
    await w.db.commit()
    return {"gift_id": str(gift.id)}


async def hr_deduction(w: World) -> Params:
    """A's person is a GAA employee with a dues deduction to confirm; B's person
    holds the same self-service permission."""
    _totp_keys(w)
    ops, _, _accounts = await payroll_setup.departments(w.db)
    employee = await payroll_setup.employee_in(w.db, ops)
    preparer = await make_db_user(w.db, superuser=True)
    admin = await payroll_setup.headers_for(w.db, preparer, mfa=True)
    payroll = f"{API}/hr/payroll"
    tables = (
        await w.client.get(
            f"{payroll}/statutory-tables?organisation_id=gaa", headers=admin
        )
    ).json()
    dues = next(t for t in tables["deduction_types"] if t["code"] == "UNION_DUES")
    created = await w.client.post(
        f"{payroll}/employee-deductions",
        headers=admin,
        json={
            "organisation_id": "gaa",
            "user_id": str(employee.id),
            "deduction_type_id": dues["id"],
            "employee_amount_minor": 1_000,
            "effective_from": "2026-09-01",
            "authorisation_reference": "Signed dues form, synthetic",
        },
    )
    assert created.status_code == 201, created.text
    stranger = await make_db_user(w.db)
    for tenant, user in ((w.a, employee), (w.b, stranger)):
        role, _ = await make_role_with_permission(w.db, "hr.payroll.read.self")
        await assign_role(w.db, user=user, role=role)
        tenant.app_headers = await payroll_setup.headers_for(w.db, user)
    return {"deduction_id": created.json()["id"]}


def _totp_keys(w: World) -> None:
    w.monkeypatch.setattr(
        auth_settings, "AUTH_TOTP_ENCRYPTION_KEYS", [Fernet.generate_key().decode()]
    )


async def _org_member(w: World) -> str:
    """A's person joins A's organisation as a member; returns the membership id."""
    membership = await org_service.add_member(
        w.db,
        organisation_id=w.a.org_id,
        user_id=w.a.person.id,
        role=MembershipRole.MEMBER,
    )
    await w.db.commit()
    return str(membership.id)


async def organisations_membership(w: World) -> Params:
    return {"membership_id": await _org_member(w)}


async def organisations_grant(w: World) -> Params:
    membership_id = await _org_member(w)
    response = await w.client.post(
        f"{API}/organisations/org/members/{membership_id}/grants",
        headers=_headers(w.a, "org"),
        json={"role_key": "events-door"},
    )
    assert response.status_code == 201, response.text
    return {"membership_id": membership_id, "grant_id": response.json()["id"]}


async def organisations_api_key(w: World) -> Params:
    response = await w.client.post(
        f"{API}/organisations/org/api-keys",
        headers=_headers(w.a, "org"),
        json={"name": "Matrix kiosk", "scopes": ["bookings.read"]},
    )
    assert response.status_code == 201, response.text
    return {"key_id": response.json()["id"]}


def _no_network(w: World) -> None:
    """Webhook hosts resolve to a public address and deliveries are answered here."""

    async def resolve(_: str) -> list[str]:
        return ["93.184.216.34"]

    w.monkeypatch.setattr(ssrf, "resolve_host", resolve)
    w.monkeypatch.setattr(
        delivery,
        "_client",
        lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(lambda _: httpx.Response(200)),
            follow_redirects=False,
        ),
    )


async def webhooks_endpoint(w: World) -> Params:
    _secret_keys(w)
    _no_network(w)
    response = await w.client.post(
        f"{API}/webhooks-out/org/endpoints",
        headers=_headers(w.a, "org"),
        json={
            "url": "https://hooks.example.com/matrix",
            "event_types": ["booking.created"],
        },
    )
    assert response.status_code == 201, response.text
    return {"endpoint_id": response.json()["id"]}


MATRIX_BARCODE = "5000112637922"


async def commerce_product(w: World) -> Params:
    """A product of A with one unit carrying ``MATRIX_BARCODE``; both tenants hold
    Commerce (written directly: it is not in the entitlement catalogue)."""
    for tenant in (w.a, w.b):
        w.db.add(
            OrganisationApp(
                organisation_id=tenant.org_id, app_key=COMMERCE_APP, enabled=True
            )
        )
    await w.db.commit()
    created = await w.client.post(
        f"{API}/commerce/org/products",
        headers=_headers(w.a, "org"),
        json={"name": "Matrix milk", "base_unit": "each"},
    )
    assert created.status_code == 201, created.text
    product_id = created.json()["id"]
    unit = await w.client.post(
        f"{API}/commerce/org/products/{product_id}/units",
        headers=_headers(w.a, "org"),
        json={
            "id": str(uuid.uuid4()),
            "name": "Matrix case",
            "units_per_unit": 12,
            "barcode": MATRIX_BARCODE,
        },
    )
    assert unit.status_code == 201, unit.text
    return {"product_id": product_id, "barcode": MATRIX_BARCODE}


async def salesbus_run(w: World) -> Params:
    """A route of A with two stops, today's run and a visit at the first stop;
    both tenants hold Commerce. ``stop_id`` is the second, unvisited stop."""
    for tenant in (w.a, w.b):
        w.db.add(
            OrganisationApp(
                organisation_id=tenant.org_id, app_key=COMMERCE_APP, enabled=True
            )
        )
    await w.db.commit()
    route = await w.client.post(
        f"{API}/commerce/org/salesbus/routes",
        headers=_headers(w.a, "org"),
        json={"name": "Matrix route", "stops": [{"label": "One"}, {"label": "Two"}]},
    )
    assert route.status_code == 201, route.text
    stops = [stop["id"] for stop in route.json()["stops"]]
    run = await w.client.post(
        f"{API}/commerce/org/salesbus/runs",
        headers=_headers(w.a, "org"),
        json={"route_id": route.json()["id"]},
    )
    assert run.status_code == 201, run.text
    run_id = run.json()["id"]
    visit = await w.client.post(
        f"{API}/commerce/org/salesbus/runs/{run_id}/visits",
        headers=_headers(w.a, "org"),
        json={
            "id": str(uuid.uuid4()),
            "stop_id": stops[0],
            "outcome": "visited",
            "arrived_at": utc_now().isoformat(),
            "cash_collected_minor": 100,
        },
    )
    assert visit.status_code == 201, visit.text
    return {"run_id": run_id, "stop_id": stops[1]}


async def commerce_sale(w: World) -> Params:
    """A cash sale of A (one custom line); both tenants hold Commerce."""
    for tenant in (w.a, w.b):
        w.db.add(
            OrganisationApp(
                organisation_id=tenant.org_id, app_key=COMMERCE_APP, enabled=True
            )
        )
    await w.db.commit()
    sale = await w.client.post(
        f"{API}/commerce/org/sales",
        headers=_headers(w.a, "org"),
        json={
            "id": str(uuid.uuid4()),
            "lines": [
                {
                    "description": "Matrix item",
                    "quantity": 1,
                    "unit_price_minor": 250,
                    "vat_rate_bp": 0,
                }
            ],
            "tendered_minor": 250,
        },
    )
    assert sale.status_code == 201, sale.text
    return {"sale_id": sale.json()["id"]}


# --- the matrix ------------------------------------------------------------------------

LATER = (utc_now().replace(second=0, microsecond=0) + timedelta(days=9)).isoformat()
REASON = {"reason": "Matrix probe"}
B = "/bookings/org/bookings/{booking_id}"
P = "/bookings/org/providers/{provider_id}"
C = "/contacts/org/contacts/{contact_id}"
EO = "/events/org"
PI = "/payments/org/intents/{intent_id}"
WE = "/webhooks-out/org/endpoints/{endpoint_id}"
CP = "/commerce/org/products/{product_id}"
SR = "/commerce/org/salesbus/runs/{run_id}"
CS = "/commerce/org/sales/{sale_id}"

CASES: list[Case] = [
    # bookings
    Case("GET", B, bookings_booking),
    Case("POST", f"{B}/cancel", bookings_booking, REASON),
    Case("POST", f"{B}/complete", bookings_booking),
    Case("POST", f"{B}/confirm", bookings_booking, control_ok=False),
    Case("POST", f"{B}/decline", bookings_booking, REASON, control_ok=False),
    Case(
        "POST",
        f"{B}/deposit-received",
        bookings_booking,
        {"method": "cash"},
        control_ok=False,
    ),
    Case("DELETE", f"{B}/deposit-received", bookings_booking, control_ok=False),
    Case(
        "POST",
        f"{B}/manual-deposit",
        bookings_booking,
        {"method": "cash"},
        control_ok=False,
    ),
    Case("POST", f"{B}/no-show", bookings_booking),
    Case("POST", f"{B}/reschedule", bookings_booking, {"starts_at": LATER}),
    Case("DELETE", "/bookings/org/closures/{closure_id}", bookings_closure),
    Case("GET", "/bookings/org/customers/{customer_id}/notes", bookings_booking),
    Case(
        "PUT",
        "/bookings/org/customers/{customer_id}/notes",
        bookings_booking,
        {"staff_notes": "Matrix probe"},
    ),
    Case(
        "GET", "/bookings/org/customers/{customer_id}/notes/history", bookings_booking
    ),
    Case("DELETE", "/bookings/org/exceptions/{exception_id}", bookings_exception),
    Case("DELETE", "/bookings/org/external-calendars/{feed_id}", bookings_feed),
    Case(
        "PATCH",
        "/bookings/org/external-calendars/{feed_id}",
        bookings_feed,
        {"enabled": False},
    ),
    Case(
        "POST",
        "/bookings/org/external-calendars/{feed_id}/refresh",
        bookings_feed,
        control=False,
    ),
    Case("DELETE", "/bookings/org/gallery/{photo_id}", bookings_photo),
    Case("PATCH", P, bookings_provider, {"name": "Taken over"}),
    Case("GET", f"{P}/exceptions", bookings_provider),
    Case(
        "POST",
        f"{P}/exceptions",
        bookings_provider,
        {
            "kind": "time_off",
            "starts_at": LATER,
            "ends_at": (
                utc_now().replace(microsecond=0) + timedelta(days=9, hours=1)
            ).isoformat(),
        },
    ),
    Case("GET", f"{P}/hours", bookings_provider),
    Case("PUT", f"{P}/hours", bookings_provider, {"periods": []}),
    Case("GET", f"{P}/offers", bookings_provider),
    Case("DELETE", f"{P}/services/{{service_id}}/offer", bookings_offer),
    Case(
        "PUT",
        f"{P}/services/{{service_id}}/offer",
        bookings_offer,
        {"price_minor": 100},
    ),
    Case(
        "PATCH",
        "/bookings/org/services/{service_id}",
        bookings_service,
        {"active": False},
    ),
    Case("DELETE", "/bookings/org/waitlist/{entry_id}", bookings_waitlist),
    # contacts
    Case("GET", C, contacts_contact),
    Case("PATCH", C, contacts_contact, {"name": "Taken over"}),
    Case("GET", f"{C}/consents", contacts_contact),
    Case(
        "POST",
        f"{C}/consents",
        contacts_contact,
        {"purpose": "marketing", "granted": True},
    ),
    Case("POST", f"{C}/erase", contacts_contact),
    Case(
        "POST",
        f"{C}/merge",
        contacts_contact,
        lambda p: {"drop_contact_id": p["drop_contact_id"]},
    ),
    # events
    Case("GET", "/events/me/orders/{order_id}", events_order, auth="events"),
    Case("GET", "/events/me/tickets/{ticket_id}", events_ticket, auth="events"),
    Case(
        "POST",
        "/events/me/tickets/{ticket_id}/cancel",
        events_ticket,
        auth="events",
        control_ok=False,
    ),
    Case("GET", f"{EO}/events/{{listing_id}}/attendees", events_listing),
    Case(
        "POST",
        f"{EO}/events/{{listing_id}}/cancel",
        events_listing,
        {"confirm": True},
    ),
    Case("GET", f"{EO}/events/{{listing_id}}/orders", events_listing),
    Case("GET", f"{EO}/orders/{{order_id}}", events_order),
    Case("POST", f"{EO}/orders/{{order_id}}/cancel", events_order, {}),
    Case(
        "POST",
        f"{EO}/orders/{{order_id}}/manual-payments",
        events_order,
        {"method": "cash"},
    ),
    Case(
        "POST",
        f"{EO}/orders/{{order_id}}/refunds",
        events_order,
        {"reason": "Matrix probe"},
        control_ok=False,
    ),
    # hr
    Case(
        "POST",
        "/hr/payroll/me/deductions/{deduction_id}/confirmation",
        hr_deduction,
        auth="hr",
    ),
    # payments
    Case("GET", PI, payments_intent),
    Case("POST", f"{PI}/manual-payments", payments_intent, {"method": "cash"}),
    Case(
        "POST",
        f"{PI}/refunds",
        payments_intent,
        {"amount_minor": 100, "reason": "Matrix probe"},
        control_ok=False,
    ),
    Case(
        "POST",
        f"{PI}/wipay-refunds",
        payments_intent,
        {
            "amount_minor": 100,
            "wipay_reference": "MATRIX-1",
            "refunded_on": date.today().isoformat(),
            "reason": "Matrix probe",
        },
        control_ok=False,
    ),
    # rewards
    Case(
        "POST",
        "/rewards/me/gifts/{gift_id}/reverse",
        rewards_gift,
        auth="account",
    ),
    Case(
        "POST",
        "/rewards/me/redemptions/{redemption_id}/cancel",
        rewards_redemption,
        auth="account",
    ),
    Case("POST", "/rewards/org/challenges/{challenge_id}/pause", rewards_challenge),
    Case("POST", "/rewards/org/challenges/{challenge_id}/resume", rewards_challenge),
    Case("POST", "/rewards/org/programs/{program_id}/pause", rewards_program),
    Case("POST", "/rewards/org/programs/{program_id}/resume", rewards_program),
    Case("PATCH", "/rewards/org/trails/{trail_id}", rewards_trail, {"name": "Mine"}),
    Case(
        "POST",
        "/rewards/org/trails/{trail_id}/stops",
        rewards_trail,
        {"label": "Stop", "required_check_in": False},
    ),
    Case("GET", "/rewards/org/venues/{venue_id}/qr-token", rewards_venue),
    # organisations
    Case("POST", "/organisations/org/api-keys/{key_id}/revoke", organisations_api_key),
    Case(
        "POST", "/organisations/org/api-keys/{key_id}/rotate", organisations_api_key, {}
    ),
    Case("POST", "/organisations/org/grants/{grant_id}/revoke", organisations_grant),
    Case(
        "GET", "/organisations/org/members/{membership_id}/grants", organisations_grant
    ),
    Case(
        "POST",
        "/organisations/org/members/{membership_id}/grants",
        organisations_membership,
        {"role_key": "events-door"},
    ),
    Case(
        "GET",
        "/organisations/org/members/{membership_id}/issued-grants",
        organisations_membership,
    ),
    # webhooks_out
    Case("DELETE", WE, webhooks_endpoint),
    Case("PATCH", WE, webhooks_endpoint, {"description": "Taken over"}),
    Case("GET", f"{WE}/deliveries", webhooks_endpoint),
    Case("POST", f"{WE}/rotate-secret", webhooks_endpoint),
    Case("POST", f"{WE}/test", webhooks_endpoint),
    # commerce
    Case("GET", "/commerce/org/barcodes/{barcode}", commerce_product),
    Case("GET", CP, commerce_product),
    Case("PATCH", CP, commerce_product, {"zero_rated": True}),
    Case("PUT", f"{CP}/favourite", commerce_product, {"position": 1}),
    Case("DELETE", f"{CP}/favourite", commerce_product),
    Case("GET", f"{CP}/prices", commerce_product),
    Case("POST", f"{CP}/prices", commerce_product, {"amount_minor": 100}),
    Case("GET", f"{CP}/units", commerce_product),
    Case(
        "POST",
        f"{CP}/units",
        commerce_product,
        lambda _: {
            "id": str(uuid.uuid4()),
            "name": "Taken over",
            "units_per_unit": 6,
            "barcode": None,
        },
    ),
    Case("GET", CS, commerce_sale),
    Case(
        "POST",
        f"{CS}/voids",
        commerce_sale,
        lambda _: {"id": str(uuid.uuid4()), "reason": "Matrix probe"},
    ),
    Case("GET", SR, salesbus_run),
    Case("GET", f"{SR}/summary", salesbus_run),
    Case("GET", f"{SR}/visits", salesbus_run),
    Case(
        "POST",
        f"{SR}/visits",
        salesbus_run,
        lambda p: {
            "id": str(uuid.uuid4()),
            "stop_id": p["stop_id"],
            "outcome": "skipped",
            "arrived_at": utc_now().isoformat(),
            "skip_reason": "Matrix probe",
        },
    ),
]


# --- the inventory ---------------------------------------------------------------------


def _segments(path: str) -> list[str]:
    return [segment for segment in path.split("/") if segment]


def _in_scope(path: str) -> bool:
    """``/api/v1/<domain>/.../{me|org}/...{param}`` outside ``PENDING_DOMAINS``."""
    if not path.startswith(f"{API}/") or "{" not in path:
        return False
    segments = _segments(path.removeprefix(API))
    return segments[0] not in PENDING_DOMAINS and any(s in ZONES for s in segments[1:])


def _api_paths() -> set[tuple[str, str]]:
    """Every (method, path) of the API, the path relative to the API prefix."""
    found = set()
    for context in iter_route_contexts(app.routes):
        path = context.path_format
        if not isinstance(context.original_route, APIRoute) or path is None:
            continue
        if not path.startswith(f"{API}/"):
            continue
        found.update(
            (method, path.removeprefix(API))
            for method in context.methods or set()
            if method not in {"HEAD", "OPTIONS"}
        )
    return found


def _routes() -> set[tuple[str, str]]:
    return {(m, p) for m, p in _api_paths() if _in_scope(API + p)}


def test_every_route_is_covered() -> None:
    routes = _routes()
    assert len(routes) > 50, "the walk found too few routes"
    covered = {(case.method, case.path) for case in CASES}
    assert len(covered) == len(CASES), "a route has two cases"
    missing = sorted(routes - covered - set(ALLOWED))
    stale = sorted((covered | set(ALLOWED)) - routes)
    both = sorted(covered & set(ALLOWED))
    assert missing == [], f"routes with no case and no allowlist entry: {missing}"
    assert stale == [], f"cases or allowlist entries for missing routes: {stale}"
    assert both == [], f"routes both generated and allowlisted: {both}"
    assert all(reason.strip() for reason in ALLOWED.values())


def test_pending_domains_still_have_routes() -> None:
    """The pending set is pinned, cites an issue, is live and has no cases."""
    assert frozenset(PENDING_DOMAINS) == EXPECTED_PENDING
    uncited = [d for d, why in PENDING_DOMAINS.items() if not re.search(r"#\d+", why)]
    assert uncited == [], f"pending reasons must cite an issue (#N): {uncited}"
    domains = {
        _segments(path)[0]
        for _, path in _api_paths()
        if "{" in path and any(s in ZONES for s in _segments(path)[1:])
    }
    assert sorted(set(PENDING_DOMAINS) - domains) == []
    cased = sorted({_segments(c.path)[0] for c in CASES} & set(PENDING_DOMAINS))
    assert cased == [], f"pending domains that already have cases: {cased}"


# --- the probe -------------------------------------------------------------------------


@pytest.fixture
def world_setup(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(limiter, "enabled", False)
    flags.clear_cache()
    yield monkeypatch
    flags.clear_cache()


def _url(case: Case, params: Params) -> str:
    return API + case.path.format(**params)


def _body(case: Case, params: Params) -> dict[str, Any] | None:
    return case.body(params) if callable(case.body) else case.body


@pytest.mark.parametrize(
    "case", CASES, ids=[f"{case.method} {case.path}" for case in CASES]
)
async def test_another_tenant_is_refused(
    case: Case,
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    events_db: SessionFactory,
    world_setup: pytest.MonkeyPatch,
) -> None:
    world = World(
        db=db_async,
        client=async_client,
        events=events_db,
        monkeypatch=world_setup,
        a=await _tenant(db_async, "Tenant A"),
        b=await _tenant(db_async, "Tenant B"),
    )
    params = await case.make(world)
    url, body = _url(case, params), _body(case, params)

    probes = [("as B", _headers(world.b, case.auth))]
    if case.auth == "org":
        probes.append(("as B naming A", _headers(world.b, "org", world.a.org_id)))
    for label, headers in probes:
        response = await async_client.request(
            case.method, url, headers=headers, json=body
        )
        assert response.status_code in REFUSED, (
            f"LEAK? {case.method} {case.path} {label}: "
            f"{response.status_code} {response.text[:300]}"
        )

    if case.control:
        own = await async_client.request(
            case.method, url, headers=_headers(world.a, case.auth), json=body
        )
        assert own.status_code not in {401, 403, 404}, (
            f"control: A cannot reach its own record through {case.method} "
            f"{case.path}: {own.status_code} {own.text[:300]}"
        )
        assert own.status_code < 500, own.text[:300]
        if case.control_ok:
            assert own.status_code < 300, (
                f"control: A's own {case.method} {case.path} did not succeed: "
                f"{own.status_code} {own.text[:300]}"
            )
