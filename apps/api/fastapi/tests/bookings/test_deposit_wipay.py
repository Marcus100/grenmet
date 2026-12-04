"""Bookings deposits by provider (21 Nov 2026): WiPay first, then the business's own
payment link, then Stripe test mode, else no online deposit (paid in the salon)."""

import uuid
from datetime import timedelta

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit.models import AuditEntry
from src.bookings import deposit_payments, deposits
from src.bookings.models import BookingProfile, Service
from src.bookings.schemas import BookingProfileUpdate
from src.payments.models import LedgerEntry, LedgerKind
from tests.bookings.test_deposits import (
    DEPOSIT,
    _book_deposit,
    _deposit_studio,
    _drain,
    _events,
    _intent,
)
from tests.bookings.test_public_bookings import API, MANAGE, Studio, _booking_for
from tests.payments import wipay_support
from tests.payments.wipay_support import (
    WIPAY_ACCOUNT_NUMBER,
    WIPAY_API_KEY,
    WIPAY_WEBHOOK_SECRET,
    payment_webhook,
    return_query,
    signed_webhook,
)

# The fixtures live in wipay_support; bound here by name (as test_deposits does).
org_secret_keys = wipay_support.org_secret_keys
wipay_env = wipay_support.wipay_env

LINK = "https://paypal.me/salon"
PAYMENTS = "/api/v1/payments"


async def _enable_wipay(client: httpx.AsyncClient, studio: Studio) -> None:
    response = await client.put(
        f"{PAYMENTS}/org/merchant-accounts/wipay",
        headers=studio.headers,
        json={
            "environment": "sandbox",
            "enabled": True,
            "account_number": WIPAY_ACCOUNT_NUMBER,
            "api_key": WIPAY_API_KEY,
            "webhook_secret": WIPAY_WEBHOOK_SECRET,
        },
    )
    assert response.status_code == 200, response.text


async def _set_link(db: AsyncSession, studio: Studio, link: str | None) -> None:
    profile = await db.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    profile.deposit_payment_link = link
    await db.commit()


async def _detail(client: httpx.AsyncClient, studio: Studio, booking_id: str) -> dict:
    response = await client.get(
        f"{API}/org/bookings/{booking_id}", headers=studio.headers
    )
    assert response.status_code == 200, response.text
    return response.json()


# --- which rail a booking uses -----------------------------------------------------------


async def test_with_no_online_route_the_booking_takes_no_deposit(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=None)
    # No deposit, so no email proof is asked for either.
    receipt = await _book_deposit(async_client, studio, db=db_async, verify=False)

    booking = receipt["booking"]
    assert receipt["payment_required"] is False
    assert receipt["checkout_url"] is None
    assert booking["deposit_minor"] == 0
    assert booking["status"] != "pending_payment"
    assert await _intent(db_async, booking["id"]) is None


async def test_the_business_payment_link_is_the_deposit_checkout(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    receipt = await _book_deposit(async_client, studio, db=db_async)

    assert receipt["payment_required"] is True
    assert receipt["checkout_url"] == LINK
    booking = receipt["booking"]
    assert booking["status"] == "pending_payment"
    assert booking["payment"]["checkout_url"] == LINK
    assert booking["payment"]["amount_minor"] == DEPOSIT


@pytest.mark.usefixtures("wipay_env")
async def test_wipay_is_preferred_over_the_payment_link(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)

    assert receipt["checkout_url"] != LINK
    assert receipt["checkout_url"].startswith("https://gdsb.wipayfinancial.com/")
    intent = await _intent(db_async, receipt["booking"]["id"])
    assert intent is not None
    assert intent.provider == "wipay"


@pytest.mark.usefixtures("wipay_env")
async def test_a_disabled_wipay_falls_back_to_the_payment_link(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    await _enable_wipay(async_client, studio)
    await async_client.put(
        f"{PAYMENTS}/org/merchant-accounts/wipay",
        headers=studio.headers,
        json={"environment": "sandbox", "enabled": False},
    )
    receipt = await _book_deposit(async_client, studio, db=db_async)
    assert receipt["checkout_url"] == LINK


@pytest.mark.usefixtures("wipay_env")
async def test_a_non_xcd_profile_never_routes_to_wipay(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    # #2124 item 7: WiPay settles in XCD only; a EUR deposit falls through to the link.
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    await _enable_wipay(async_client, studio)
    profile = await db_async.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    assert await deposit_payments.deposit_route(db_async, profile) is (
        deposit_payments.BookingDepositRoute.WIPAY
    )
    profile.currency = "EUR"
    await db_async.commit()
    assert await deposit_payments.deposit_route(db_async, profile) is (
        deposit_payments.BookingDepositRoute.PAYMENT_LINK
    )


# --- the payment link ---------------------------------------------------------------------


async def test_staff_mark_the_payment_link_deposit_received_and_it_is_audited(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking_id = receipt["booking"]["id"]

    response = await async_client.post(
        f"{API}/org/bookings/{booking_id}/manual-deposit",
        headers={**studio.headers, "Idempotency-Key": uuid.uuid4().hex},
        json={"method": "payment_link", "reference": "LINK-REF-7"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["deposit_captured_minor"] == DEPOSIT

    await _drain(db_async)
    assert (await _booking_for(db_async, booking_id)).status == "confirmed"
    assert "Deposit recorded by hand (payment_link)" in [
        e.note for e in await _events(db_async, booking_id)
    ]
    entry = await db_async.scalar(
        select(AuditEntry)
        .where(AuditEntry.entity_type == "booking", AuditEntry.entity_id == booking_id)
        .execution_options(populate_existing=True)
    )
    assert entry is not None
    assert entry.action == "manual_deposit"
    assert entry.actor_user_id is not None
    fields = {c["field"]: c["new"] for c in entry.changes}
    assert fields["method"] == "payment_link"


async def test_the_payment_link_survives_a_profile_save_that_leaves_it_out(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    response = await async_client.put(
        f"{API}/org/profile",
        headers=studio.headers,
        json={
            "public_slug": studio.slug,
            "display_name": "Babydoll Beauty Bar",
            "enabled": True,
            "lead_time_min": 0,
            "horizon_days": 365,
            "manage_url_template": MANAGE,
        },
    )
    assert response.status_code == 200, response.text
    profile = await db_async.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    await db_async.refresh(profile)
    assert profile.deposit_payment_link == LINK


@pytest.mark.parametrize(
    "link",
    [
        "http://paypal.me/salon",  # not https
        "javascript:alert(1)",
        "ftp://paypal.me/salon",
        "https://user:secret@paypal.me/salon",  # credentials in the link
        "https:///deposit",  # no host
        "https://paypal.me/salon now",  # whitespace
        "https://paypal.me/" + "a" * 2000,  # too long
    ],
)
def test_an_unsafe_payment_link_is_refused(link: str) -> None:
    with pytest.raises(ValidationError):
        BookingProfileUpdate(
            public_slug="salon-link-check",
            display_name="Salon",
            deposit_payment_link=link,
        )


@pytest.mark.parametrize(
    ("given", "stored"),
    [
        (LINK, LINK),
        (
            "https://paypal.me/salon?ref=salon",
            "https://paypal.me/salon?ref=salon",
        ),
        ("  " + LINK + "  ", LINK),
        ("", None),
        ("   ", None),
        (None, None),
    ],
)
def test_a_valid_payment_link_is_kept_and_blank_clears_it(
    given: str | None, stored: str | None
) -> None:
    profile = BookingProfileUpdate(
        public_slug="salon-link-check",
        display_name="Salon",
        deposit_payment_link=given,
    )
    assert profile.deposit_payment_link == stored


# --- WiPay confirms the deposit -------------------------------------------------------------


@pytest.mark.usefixtures("wipay_env")
async def test_a_verified_wipay_return_confirms_the_deposit(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=None)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking_id = receipt["booking"]["id"]
    intent = await _intent(db_async, booking_id)
    assert intent is not None

    response = await async_client.get(
        f"{PAYMENTS}/public/returns/wipay",
        params=return_query(
            order_id=intent.id.hex,
            transaction_id=intent.provider_ref or "",
            amount_minor=DEPOSIT,
        ),
        follow_redirects=False,
    )
    assert response.status_code == 303
    assert "result=paid" in response.headers["location"]
    assert booking_id in response.headers["location"]

    await _drain(db_async)
    assert (await _booking_for(db_async, booking_id)).status == "confirmed"
    detail = await _detail(async_client, studio, booking_id)
    assert detail["deposit_captured_minor"] == DEPOSIT


@pytest.mark.usefixtures("wipay_env")
async def test_a_tampered_wipay_return_leaves_the_deposit_unpaid(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=None)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking_id = receipt["booking"]["id"]
    intent = await _intent(db_async, booking_id)
    assert intent is not None
    intent_id, order_id = intent.id, intent.id.hex
    params = return_query(
        order_id=order_id,
        transaction_id=intent.provider_ref or "",
        amount_minor=DEPOSIT,
    )
    params["transaction_id"] = "SB-99-1-forged-20261121120000"

    response = await async_client.get(
        f"{PAYMENTS}/public/returns/wipay", params=params, follow_redirects=False
    )
    assert response.status_code == 400
    await _drain(db_async)
    assert (await _booking_for(db_async, booking_id)).status == "pending_payment"
    charges = await db_async.scalar(
        select(LedgerEntry.id).where(
            LedgerEntry.intent_id == intent_id,
            LedgerEntry.kind == LedgerKind.CHARGE.value,
        )
    )
    assert charges is None


@pytest.mark.usefixtures("wipay_env")
async def test_a_wipay_webhook_confirms_the_deposit_once(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=None)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking_id = receipt["booking"]["id"]
    intent = await _intent(db_async, booking_id)
    assert intent is not None
    intent_id, order_id, transaction_id = intent.id, intent.id.hex, intent.provider_ref
    envelope = payment_webhook(
        "payment.success",
        order_id=order_id,
        transaction_id=transaction_id or "",
        amount_minor=DEPOSIT,
    )
    body, headers = signed_webhook(envelope)
    for _ in range(2):  # WiPay retries; the second delivery must change nothing
        response = await async_client.post(
            f"{PAYMENTS}/public/webhooks/wipay", content=body, headers=headers
        )
        assert response.status_code == 200, response.text

    await _drain(db_async)
    assert (await _booking_for(db_async, booking_id)).status == "confirmed"
    charges = list(
        await db_async.scalars(
            select(LedgerEntry.id).where(
                LedgerEntry.intent_id == intent_id,
                LedgerEntry.kind == LedgerKind.CHARGE.value,
            )
        )
    )
    assert len(charges) == 1


# --- review round 2: summaries, no silent fall-through, refunds the studio must make ----


async def test_payment_summaries_carry_the_business_payment_link(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    from src.bookings.models import Booking
    from src.bookings.schemas import BookingPaymentStatus

    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking = await db_async.get(Booking, uuid.UUID(receipt["booking"]["id"]))
    assert booking is not None
    summaries = await deposit_payments.payment_summaries(db_async, [booking])
    summary = summaries[booking.id]
    assert summary is not None
    assert summary.status == BookingPaymentStatus.DUE
    assert summary.checkout_url == LINK


async def test_asking_for_an_online_deposit_with_no_rail_fails_the_booking(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    from src.bookings.exceptions import BookingConflictError
    from src.bookings.models import Booking, BookingProfile

    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking = await db_async.get(Booking, uuid.UUID(receipt["booking"]["id"]))
    assert booking is not None
    profile = await db_async.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    profile.deposit_payment_link = None
    await db_async.commit()
    with pytest.raises(BookingConflictError) as raised:
        await deposit_payments.start_deposit(db_async, booking, None)
    assert raised.value.status_code == 409


@pytest.mark.usefixtures("wipay_env")
async def test_a_refused_refund_is_noted_and_the_studio_is_emailed(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    from src.bookings import deposits
    from src.bookings.models import Booking
    from src.outbox import Outbox

    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=None)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking_id = receipt["booking"]["id"]
    intent = await _intent(db_async, booking_id)
    assert intent is not None
    returned = await async_client.get(
        f"{PAYMENTS}/public/returns/wipay",
        params=return_query(
            order_id=intent.id.hex,
            transaction_id=intent.provider_ref or "",
            amount_minor=DEPOSIT,
        ),
        follow_redirects=False,
    )
    assert returned.status_code == 303, returned.text
    await db_async.refresh(intent)
    assert intent.status == "succeeded", intent.status
    # A payment lands after the booking was cancelled: WiPay cannot refund it here.
    booking = await db_async.get(Booking, uuid.UUID(booking_id))
    assert booking is not None
    booking.status = "cancelled"
    await db_async.commit()
    result = await deposits.confirm_paid(
        db_async,
        organisation_id=studio.org_id,
        booking_id=uuid.UUID(booking_id),
    )
    assert result == "refunded"

    notes = [e.note or "" for e in await _events(db_async, booking_id)]
    assert any("refund failed; refund it by hand" in note for note in notes), (
        result,
        notes,
    )
    queued = list(
        await db_async.scalars(
            select(Outbox).where(
                Outbox.organisation_id == studio.org_id,
                Outbox.dedupe_key.like("booking-refund-refused:%"),
            )
        )
    )
    assert len(queued) == 1


@pytest.mark.usefixtures("wipay_env")
async def test_the_refund_refused_email_is_queued_once_per_deposit(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    from src.bookings import deposits
    from src.bookings.models import Booking
    from src.outbox import Outbox

    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=None)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking_id = receipt["booking"]["id"]
    intent = await _intent(db_async, booking_id)
    assert intent is not None
    returned = await async_client.get(
        f"{PAYMENTS}/public/returns/wipay",
        params=return_query(
            order_id=intent.id.hex,
            transaction_id=intent.provider_ref or "",
            amount_minor=DEPOSIT,
        ),
        follow_redirects=False,
    )
    assert returned.status_code == 303
    booking = await db_async.get(Booking, uuid.UUID(booking_id))
    assert booking is not None
    booking.status = "cancelled"
    await db_async.commit()
    for _ in range(2):  # the same late payment reported twice
        await deposits.confirm_paid(
            db_async, organisation_id=studio.org_id, booking_id=uuid.UUID(booking_id)
        )
    queued = list(
        await db_async.scalars(
            select(Outbox).where(
                Outbox.organisation_id == studio.org_id,
                Outbox.dedupe_key.like("booking-refund-refused:%"),
            )
        )
    )
    assert len(queued) == 1
    assert queued[0].dedupe_key == (
        f"booking-refund-refused:{booking_id}:paid-after-cancel:{intent.id}"
    )


@pytest.mark.usefixtures("wipay_env")
async def test_each_refused_refund_event_is_keyed_by_its_event(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    """#1671 item 5: the key is built from the booking, the event and the deposit, never
    a random value, so a retry of one event queues nothing new while a different refused
    refund for the same booking still reaches the studio."""
    from src.bookings import public
    from src.bookings.models import Booking
    from src.outbox import Outbox

    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=None)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking_id = receipt["booking"]["id"]
    booking = await db_async.get(Booking, uuid.UUID(booking_id))
    assert booking is not None
    for event in ("cancelled", "cancelled", "paid-after-cancel"):
        managed = await public.load_by_id(db_async, booking.id, studio.org_id)
        await public.refund_refused_notice(db_async, managed, event)
        await db_async.commit()
    keys = sorted(
        await db_async.scalars(
            select(Outbox.dedupe_key).where(
                Outbox.organisation_id == studio.org_id,
                Outbox.dedupe_key.like("booking-refund-refused:%"),
            )
        )
    )
    intent = await _intent(db_async, booking_id)
    assert intent is not None
    assert keys == [
        f"booking-refund-refused:{booking_id}:cancelled:{intent.id}",
        f"booking-refund-refused:{booking_id}:paid-after-cancel:{intent.id}",
    ]


# --- the business-wide deposit rule and the payment route (21 Nov 2026) -----------------


async def _rule_only_studio(
    db: AsyncSession, client: httpx.AsyncClient, **profile: object
) -> Studio:
    """A studio whose only deposit source is the business-wide rule: the service's own
    deposit is zeroed so the rule decides the amount."""
    studio = await _deposit_studio(db, client, **profile)
    service = await db.get(Service, uuid.UUID(studio.service_id))
    assert service is not None
    service.deposit_minor = 0
    await db.commit()
    return studio


async def test_a_rule_deposit_is_none_without_a_payment_route(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _rule_only_studio(
        db_async,
        async_client,
        deposit_payment_link=None,
        deposit_mode="percent",
        deposit_percent=10,
    )
    receipt = await _book_deposit(async_client, studio, db=db_async, verify=False)

    booking = receipt["booking"]
    assert booking["deposit_minor"] == 0
    assert receipt["payment_required"] is False
    assert receipt["checkout_url"] is None
    assert booking["status"] != "pending_payment"
    assert await _intent(db_async, booking["id"]) is None


@pytest.mark.usefixtures("wipay_env")
async def test_a_percent_rule_with_wipay_creates_the_rule_deposit_intent(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _rule_only_studio(
        db_async,
        async_client,
        deposit_payment_link=None,
        deposit_mode="percent",
        deposit_percent=10,
    )
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)

    booking = receipt["booking"]
    # 10% of the 21000 minor-unit price is 2100, already whole currency units.
    assert booking["deposit_minor"] == 2100
    assert receipt["payment_required"] is True
    assert booking["status"] == "pending_payment"
    assert booking["payment"]["amount_minor"] == 2100
    intent = await _intent(db_async, booking["id"])
    assert intent is not None
    assert intent.provider == "wipay"


@pytest.mark.usefixtures("wipay_env")
async def test_a_wipay_hold_without_a_snapshot_is_capped_at_120_minutes(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    """A booking with no hold snapshot whose deposit is a WiPay checkout is held at most
    120 minutes, as a Stripe checkout is (the sweep's SQL fallback counts both)."""
    studio = await _deposit_studio(db_async, async_client, deposit_hold_minutes=1440)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking = await _booking_for(db_async, receipt["booking"]["id"])
    booking.hold_minutes = None
    await db_async.commit()
    created = booking.created_at

    assert (
        await deposits.expire_unpaid(
            db_async,
            now=created + timedelta(minutes=100),
            organisation_id=studio.org_id,
        )
        == 0
    )
    assert (
        await deposits.expire_unpaid(
            db_async,
            now=created + timedelta(minutes=125),
            organisation_id=studio.org_id,
        )
        == 1
    )


@pytest.mark.usefixtures("wipay_env")
async def test_a_booking_in_another_currency_never_routes_to_wipay_after_a_profile_change(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    # #2124 review: the rail follows the booking's own currency. The profile moves to
    # XCD after a EUR booking was made; the booking must still not use WiPay.
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    await _enable_wipay(async_client, studio)
    profile = await db_async.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    profile.currency = "EUR"
    await db_async.commit()
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking_currency = receipt["booking"]["currency"]
    assert booking_currency == "EUR"

    profile.currency = "XCD"
    await db_async.commit()
    route = await deposit_payments.deposit_route(
        db_async, profile, currency=booking_currency
    )
    assert route is deposit_payments.BookingDepositRoute.PAYMENT_LINK
    assert not await deposit_payments.online_checkout(
        db_async, profile, currency=booking_currency
    )
    # The same profile, a booking in XCD, does route to WiPay.
    assert (
        await deposit_payments.deposit_route(db_async, profile, currency="XCD")
        is deposit_payments.BookingDepositRoute.WIPAY
    )


@pytest.mark.usefixtures("wipay_env")
async def test_a_refused_refund_with_no_deposit_queues_no_email(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """#1671 round 3: the key never falls back to a shared value. With no deposit
    intent there is no refused refund to report, so nothing is queued (and no key
    ending in ``:none`` can dedupe a later, real refusal away)."""
    from src.bookings import deposit_payments, public
    from src.bookings.models import Booking
    from src.outbox import Outbox

    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=None)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking_id = receipt["booking"]["id"]
    booking = await db_async.get(Booking, uuid.UUID(booking_id))
    assert booking is not None

    async def no_deposit(*_args: object, **_kwargs: object) -> None:
        return None

    monkeypatch.setattr(deposit_payments, "find_deposit", no_deposit)
    managed = await public.load_by_id(db_async, booking.id, studio.org_id)
    await public.refund_refused_notice(db_async, managed, "cancelled")
    await db_async.commit()
    queued = list(
        await db_async.scalars(
            select(Outbox.dedupe_key).where(
                Outbox.organisation_id == studio.org_id,
                Outbox.dedupe_key.like(f"booking-refund-refused:{booking_id}%"),
            )
        )
    )
    assert queued == []
