"""Bookings: external ICS calendars block a provider's slots (issue #1977, slice 1).

A provider's external calendar is read by the worker (and by "refresh now") through
the outbound guard: https only, public addresses only, no redirects, a size cap. Its
busy time is subtracted from availability like time off. A feed that has not read
successfully recently is shown as ``stale`` in Studio; its last known busy time keeps
blocking slots. Its address is secret: responses show the host only.
"""

import logging
import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import User
from src.bookings import external_calendar
from src.bookings.models import ExternalBusyPeriod, ExternalCalendarFeed
from src.organisations.models import MembershipRole
from src.utils.datetime import utc_now
from src.webhooks_out import ssrf
from tests.bookings.booking_day import MONDAY, utc_at, utc_iso
from tests.factories import make_user
from tests.organisations.support import headers_for, make_org

API = "/api/v1/bookings"
HOST = "calendar.example.test"
PUBLIC_ADDRESS = "93.184.216.34"
SECRET_PATH = "/ics/secret-token-7f3a91/busy.ics"
URL = f"https://{HOST}{SECRET_PATH}"
HOURS = [
    {"weekday": 0, "start_time": "09:30", "end_time": "12:30"},
    {"weekday": 0, "start_time": "13:30", "end_time": "17:30"},
]


def _ics(*events: tuple[str, str]) -> bytes:
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN"]
    for start, end in events:
        lines += [
            "BEGIN:VEVENT",
            f"DTSTART:{start}",
            f"DTEND:{end}",
            "SUMMARY:Private appointment",
            "END:VEVENT",
        ]
    lines.append("END:VCALENDAR")
    return ("\r\n".join(lines) + "\r\n").encode()


def _stamp(moment) -> str:
    return moment.strftime("%Y%m%dT%H%M%SZ")


@pytest.fixture
def public_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    async def resolve(host: str) -> list[str]:
        return [PUBLIC_ADDRESS] if host == HOST else []

    monkeypatch.setattr(ssrf, "resolve_host", resolve)


def _feed_client(
    monkeypatch: pytest.MonkeyPatch, body: bytes, status: int = 200
) -> list[httpx.Request]:
    """Route every feed read to ``body``; returns the requests seen."""
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(status, content=body)

    transport = httpx.MockTransport(handler)
    monkeypatch.setattr(
        external_calendar,
        "client",
        lambda: httpx.AsyncClient(transport=transport, trust_env=False),
    )
    return seen


@dataclass
class Studio:
    org_id: str
    owner: User
    member: User
    headers: dict[str, str]
    slug: str
    service_id: str
    provider_id: str


async def _studio(db: AsyncSession, client: httpx.AsyncClient) -> Studio:
    owner = await make_user(db)
    member = await make_user(db)
    org = await make_org(
        db,
        f"Studio {uuid.uuid4().hex[:6]}",
        members=((owner, MembershipRole.OWNER), (member, MembershipRole.MEMBER)),
        apps=("bookings",),
    )
    headers = headers_for(owner, org.id)
    slug = f"studio-{uuid.uuid4().hex[:10]}"
    profile = await client.put(
        f"{API}/org/profile",
        headers=headers,
        json={
            "public_slug": slug,
            "display_name": "Babydoll Beauty Bar",
            "enabled": True,
            "lead_time_min": 0,
            "horizon_days": 365,
        },
    )
    assert profile.status_code == 200, profile.text
    service = await client.post(
        f"{API}/org/services",
        headers=headers,
        json={"name": "Classic full set", "duration_min": 120},
    )
    assert service.status_code == 201, service.text
    provider = await client.post(
        f"{API}/org/providers",
        headers=headers,
        json={"name": "Jeriann", "service_ids": [service.json()["id"]]},
    )
    assert provider.status_code == 201, provider.text
    hours = await client.put(
        f"{API}/org/providers/{provider.json()['id']}/hours",
        headers=headers,
        json={"periods": HOURS},
    )
    assert hours.status_code == 200, hours.text
    return Studio(
        org.id,
        owner,
        member,
        headers,
        slug,
        service.json()["id"],
        provider.json()["id"],
    )


async def _connect(
    client: httpx.AsyncClient, studio: Studio, url: str = URL
) -> dict[str, Any]:
    response = await client.post(
        f"{API}/org/external-calendars",
        headers=studio.headers,
        json={"provider_id": studio.provider_id, "url": url},
    )
    assert response.status_code == 201, response.text
    return response.json()


async def _slot_starts(client: httpx.AsyncClient, studio: Studio) -> list[str]:
    response = await client.get(
        f"{API}/public/{studio.slug}/availability",
        params={
            "service_id": studio.service_id,
            "first_day": MONDAY.isoformat(),
            "last_day": MONDAY.isoformat(),
        },
    )
    assert response.status_code == 200, response.text
    return [slot["starts_at"] for slot in response.json()["slots"]]


# --- The outbound guard (no database) -------------------------------------------


@pytest.mark.parametrize(
    "url",
    [
        f"http://{HOST}/busy.ics",
        "https://user:pass@calendar.example.test/busy.ics",
        "ftp://calendar.example.test/busy.ics",
        "https://localhost/busy.ics",
    ],
)
async def test_unsafe_shapes_are_refused_before_any_network_call(
    db_async: AsyncSession, async_client: httpx.AsyncClient, url: str
) -> None:
    studio = await _studio(db_async, async_client)
    response = await async_client.post(
        f"{API}/org/external-calendars",
        headers=studio.headers,
        json={"provider_id": studio.provider_id, "url": url},
    )
    assert response.status_code == 422, response.text
    assert "secret" not in response.text
    assert url not in response.text


@pytest.mark.parametrize(
    "address",
    ["10.0.0.5", "127.0.0.1", "169.254.169.254", "192.168.1.9", "::1", "fd00::1"],
)
async def test_a_non_public_address_is_refused(
    monkeypatch: pytest.MonkeyPatch, address: str
) -> None:
    async def resolve(_host: str) -> list[str]:
        return [address]

    monkeypatch.setattr(ssrf, "resolve_host", resolve)
    seen = _feed_client(monkeypatch, _ics(("20261207T140000Z", "20261207T150000Z")))
    async with external_calendar.client() as http:
        with pytest.raises(external_calendar.FeedFetchError) as caught:
            await external_calendar._fetch_body(URL, http)
    assert caught.value.code == external_calendar.ERROR_UNSAFE_URL
    assert seen == []


@pytest.mark.usefixtures("public_dns")
async def test_a_redirect_is_not_followed() -> None:
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(302, headers={"Location": "https://10.0.0.1/secret"})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, trust_env=False) as http:
        with pytest.raises(external_calendar.FeedFetchError) as caught:
            await external_calendar._fetch_body(URL, http)
    assert caught.value.code == external_calendar.ERROR_FETCH_FAILED
    assert len(calls) == 1


@pytest.mark.usefixtures("public_dns")
async def test_an_oversize_body_is_refused() -> None:
    body = b"x" * (external_calendar.MAX_FEED_BYTES + 1)
    transport = httpx.MockTransport(lambda request: httpx.Response(200, content=body))
    async with httpx.AsyncClient(transport=transport, trust_env=False) as http:
        with pytest.raises(external_calendar.FeedFetchError) as caught:
            await external_calendar._fetch_body(URL, http)
    assert caught.value.code == external_calendar.ERROR_FETCH_FAILED


@pytest.mark.usefixtures("public_dns")
async def test_an_error_status_is_a_fetch_failure_without_the_url() -> None:
    transport = httpx.MockTransport(lambda request: httpx.Response(404))
    async with httpx.AsyncClient(transport=transport, trust_env=False) as http:
        with pytest.raises(external_calendar.FeedFetchError) as caught:
            await external_calendar._fetch_body(URL, http)
    assert str(caught.value) == external_calendar.ERROR_FETCH_FAILED
    assert "secret" not in str(caught.value)


@pytest.mark.usefixtures("public_dns")
async def test_a_body_that_is_not_a_calendar_is_recorded_as_such() -> None:
    with pytest.raises(external_calendar.FeedFetchError) as caught:
        external_calendar._read_busy(b"<html>nope</html>", "America/Grenada", utc_now())
    assert caught.value.code == external_calendar.ERROR_NOT_CALENDAR


# --- Worker, stale state and availability (database) ----------------------------


@pytest.mark.usefixtures("public_dns")
async def test_the_worker_stores_busy_time_and_replaces_it_on_each_read(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    from src.database import async_session_factory

    caplog.set_level(logging.DEBUG)
    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    _feed_client(monkeypatch, _ics((_stamp(utc_at(10)), _stamp(utc_at(11)))))
    async with external_calendar.client() as http:
        assert (
            await external_calendar.refresh_due_feeds(
                async_session_factory, http_client=http
            )
            == 1
        )

    rows = await db_async.scalars(
        select(ExternalBusyPeriod).where(
            ExternalBusyPeriod.feed_id == uuid.UUID(feed["id"])
        )
    )
    assert [(row.starts_at, row.ends_at) for row in rows] == [(utc_at(10), utc_at(11))]

    _feed_client(monkeypatch, _ics((_stamp(utc_at(15)), _stamp(utc_at(16)))))
    async with external_calendar.client() as http:
        await external_calendar.refresh_due_feeds(
            async_session_factory, http_client=http
        )
    db_async.expire_all()
    rows = await db_async.scalars(
        select(ExternalBusyPeriod).where(
            ExternalBusyPeriod.feed_id == uuid.UUID(feed["id"])
        )
    )
    assert [(row.starts_at, row.ends_at) for row in rows] == [(utc_at(15), utc_at(16))]
    # The secret path never reaches the logs, not even at debug level.
    assert "secret-token" not in caplog.text
    assert SECRET_PATH not in caplog.text


@pytest.mark.usefixtures("public_dns")
async def test_a_failed_read_records_a_code_and_keeps_the_last_busy_time(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from src.database import async_session_factory

    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    _feed_client(monkeypatch, _ics((_stamp(utc_at(10)), _stamp(utc_at(11)))))
    async with external_calendar.client() as http:
        await external_calendar.refresh_due_feeds(
            async_session_factory, http_client=http
        )

    _feed_client(monkeypatch, b"", status=500)
    async with external_calendar.client() as http:
        await external_calendar.refresh_due_feeds(
            async_session_factory, http_client=http
        )

    db_async.expire_all()
    row = await db_async.get(ExternalCalendarFeed, uuid.UUID(feed["id"]))
    assert row is not None
    assert row.last_error == external_calendar.ERROR_FETCH_FAILED
    assert row.last_success_at is not None
    kept = await db_async.scalar(
        select(func.count())
        .select_from(ExternalBusyPeriod)
        .where(ExternalBusyPeriod.feed_id == row.id)
    )
    assert kept == 1


@pytest.mark.usefixtures("public_dns")
async def test_busy_time_blocks_slots_like_time_off(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from src.database import async_session_factory

    studio = await _studio(db_async, async_client)
    before = await _slot_starts(async_client, studio)
    assert utc_iso(9, 30) in before  # the 09:30 local slot is open at first

    await _connect(async_client, studio)
    # 10:00 to 11:00 local busy: the 09:30 slot (09:30 to 11:30) and 10:00 cannot fit.
    _feed_client(monkeypatch, _ics((_stamp(utc_at(10)), _stamp(utc_at(11)))))
    async with external_calendar.client() as http:
        await external_calendar.refresh_due_feeds(
            async_session_factory, http_client=http
        )

    after = await _slot_starts(async_client, studio)
    assert utc_iso(9, 30) not in after
    assert utc_iso(13, 30) in after  # the afternoon is untouched


@pytest.mark.usefixtures("public_dns")
async def test_a_feed_that_never_read_is_stale_and_a_recent_one_is_not(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    assert feed["stale"] is True
    assert feed["last_success_at"] is None

    await db_async.execute(
        update(ExternalCalendarFeed)
        .where(ExternalCalendarFeed.id == uuid.UUID(feed["id"]))
        .values(last_success_at=utc_now() - timedelta(minutes=10))
    )
    await db_async.commit()
    listed = (
        await async_client.get(f"{API}/org/external-calendars", headers=studio.headers)
    ).json()
    assert listed[0]["stale"] is False

    await db_async.execute(
        update(ExternalCalendarFeed)
        .where(ExternalCalendarFeed.id == uuid.UUID(feed["id"]))
        .values(last_success_at=utc_now() - timedelta(hours=3))
    )
    await db_async.commit()
    listed = (
        await async_client.get(f"{API}/org/external-calendars", headers=studio.headers)
    ).json()
    assert listed[0]["stale"] is True


@pytest.mark.usefixtures("public_dns")
async def test_a_stale_feed_keeps_blocking_its_last_known_busy_time(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from src.database import async_session_factory

    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    _feed_client(monkeypatch, _ics((_stamp(utc_at(10)), _stamp(utc_at(11)))))
    async with external_calendar.client() as http:
        await external_calendar.refresh_due_feeds(
            async_session_factory, http_client=http
        )
    await db_async.execute(
        update(ExternalCalendarFeed)
        .where(ExternalCalendarFeed.id == uuid.UUID(feed["id"]))
        .values(last_success_at=utc_now() - timedelta(days=2))
    )
    await db_async.commit()

    assert utc_iso(9, 30) not in await _slot_starts(async_client, studio)


@pytest.mark.usefixtures("public_dns")
async def test_disabled_feed_does_not_block(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from src.database import async_session_factory

    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    _feed_client(monkeypatch, _ics((_stamp(utc_at(10)), _stamp(utc_at(11)))))
    async with external_calendar.client() as http:
        await external_calendar.refresh_due_feeds(
            async_session_factory, http_client=http
        )

    toggled = await async_client.patch(
        f"{API}/org/external-calendars/{feed['id']}",
        headers=studio.headers,
        json={"enabled": False},
    )
    assert toggled.status_code == 200, toggled.text
    assert utc_iso(9, 30) in await _slot_starts(async_client, studio)


@pytest.mark.usefixtures("public_dns")
async def test_recurring_series_are_counted_on_the_feed(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from src.database import async_session_factory

    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    body = (
        b"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20261207T140000Z\r\n"
        b"DTEND:20261207T150000Z\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
    )
    _feed_client(monkeypatch, body)
    async with external_calendar.client() as http:
        await external_calendar.refresh_due_feeds(
            async_session_factory, http_client=http
        )
    listed = (
        await async_client.get(f"{API}/org/external-calendars", headers=studio.headers)
    ).json()
    assert listed[0]["recurring_skipped"] == 1
    assert listed[0]["id"] == feed["id"]


# --- Routes: permissions, org scoping, masking, refresh --------------------------


@pytest.mark.usefixtures("public_dns")
async def test_a_member_can_read_but_not_change_a_feed(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    member = headers_for(studio.member, studio.org_id)

    assert (
        await async_client.get(f"{API}/org/external-calendars", headers=member)
    ).status_code == 200
    created = await async_client.post(
        f"{API}/org/external-calendars",
        headers=member,
        json={"provider_id": studio.provider_id, "url": URL},
    )
    assert created.status_code == 403
    patched = await async_client.patch(
        f"{API}/org/external-calendars/{feed['id']}",
        headers=member,
        json={"enabled": False},
    )
    assert patched.status_code == 403
    deleted = await async_client.delete(
        f"{API}/org/external-calendars/{feed['id']}", headers=member
    )
    assert deleted.status_code == 403


@pytest.mark.usefixtures("public_dns")
async def test_another_organisation_cannot_see_or_change_a_feed(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    other_owner = await make_user(db_async)
    other = await make_org(
        db_async,
        f"Other {uuid.uuid4().hex[:6]}",
        members=((other_owner, MembershipRole.OWNER),),
        apps=("bookings",),
    )
    other_headers = headers_for(other_owner, other.id)

    listed = await async_client.get(
        f"{API}/org/external-calendars", headers=other_headers
    )
    assert listed.status_code == 200
    assert listed.json() == []
    for response in (
        await async_client.patch(
            f"{API}/org/external-calendars/{feed['id']}",
            headers=other_headers,
            json={"enabled": False},
        ),
        await async_client.delete(
            f"{API}/org/external-calendars/{feed['id']}", headers=other_headers
        ),
        await async_client.post(
            f"{API}/org/external-calendars/{feed['id']}/refresh", headers=other_headers
        ),
    ):
        assert response.status_code == 404, response.text


@pytest.mark.usefixtures("public_dns")
async def test_responses_show_the_host_and_never_the_secret_path(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    created = await async_client.post(
        f"{API}/org/external-calendars",
        headers=studio.headers,
        json={"provider_id": studio.provider_id, "url": URL},
    )
    assert created.status_code == 201
    listed = await async_client.get(
        f"{API}/org/external-calendars", headers=studio.headers
    )
    for text in (created.text, listed.text):
        assert "secret-token" not in text
        assert SECRET_PATH not in text
        assert HOST in text
    assert created.json()["url_masked"] == f"https://{HOST}/…"


@pytest.mark.usefixtures("public_dns")
async def test_one_calendar_per_provider(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    await _connect(async_client, studio)
    again = await async_client.post(
        f"{API}/org/external-calendars",
        headers=studio.headers,
        json={"provider_id": studio.provider_id, "url": URL},
    )
    assert again.status_code == 409, again.text


@pytest.mark.usefixtures("public_dns")
async def test_refresh_now_reads_the_feed_and_is_rate_limited(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    _feed_client(monkeypatch, _ics((_stamp(utc_at(10)), _stamp(utc_at(11)))))

    first = await async_client.post(
        f"{API}/org/external-calendars/{feed['id']}/refresh", headers=studio.headers
    )
    assert first.status_code == 200, first.text
    assert first.json()["stale"] is False
    assert first.json()["last_error"] is None
    assert HOST in first.text and SECRET_PATH not in first.text

    second = await async_client.post(
        f"{API}/org/external-calendars/{feed['id']}/refresh", headers=studio.headers
    )
    assert second.status_code == 409


@pytest.mark.usefixtures("public_dns")
async def test_deleting_a_feed_removes_its_busy_time(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from src.database import async_session_factory

    studio = await _studio(db_async, async_client)
    feed = await _connect(async_client, studio)
    _feed_client(monkeypatch, _ics((_stamp(utc_at(10)), _stamp(utc_at(11)))))
    async with external_calendar.client() as http:
        await external_calendar.refresh_due_feeds(
            async_session_factory, http_client=http
        )

    deleted = await async_client.delete(
        f"{API}/org/external-calendars/{feed['id']}", headers=studio.headers
    )
    assert deleted.status_code == 204
    db_async.expire_all()
    remaining = await db_async.scalar(
        select(func.count()).select_from(ExternalBusyPeriod)
    )
    assert remaining == 0
    assert utc_iso(9, 30) in await _slot_starts(async_client, studio)


@pytest.mark.usefixtures("public_dns")
async def test_the_provider_must_belong_to_the_organisation(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _studio(db_async, async_client)
    response = await async_client.post(
        f"{API}/org/external-calendars",
        headers=studio.headers,
        json={"provider_id": str(uuid.uuid4()), "url": URL},
    )
    assert response.status_code == 404, response.text
