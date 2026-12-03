"""Advisory METAR cross-check against the Aviation Weather Center (#2424).

The AWC HTTP calls are mocked (httpx.MockTransport); the register database is real.
"""

import json
from collections.abc import AsyncGenerator
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.engine import Engine
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from src.auth.browser import get_browser_or_token_user
from src.eregister import awc, crosscheck
from src.eregister.config import awc_settings
from src.main import app

from . import test_eregister_entry_rules as base
from .test_eregister_validation import PAPER_ROW

register_db = base.register_db
staff_client = base.staff_client

NOW = datetime(2023, 3, 30, 13, 5, tzinfo=UTC)
HOUR = datetime(2023, 3, 30, 12, tzinfo=UTC)
AWC_RAW = "METAR TGPY 301200Z 11016KT 9999 FEW019 31/24 Q1014 NOSIG"
TYPED = "METAR TGPY 301200Z 11016KT 9999 FEW019 31/24 Q1014="
USER_AGENT = "barrels-grenada-verification"


def _payload(*items: dict[str, Any]) -> str:
    return json.dumps(list(items))


def _report(raw: str = AWC_RAW, *, kind: str = "METAR", hour: str = "12") -> dict:
    return {
        "icaoId": "TGPY",
        "reportTime": f"2023-03-30T{hour}:00:00.000Z",
        "obsTime": 1680177600,
        "metarType": kind,
        "rawOb": raw,
    }


class FakeRedis:
    def __init__(self, *, fail: bool = False) -> None:
        self.values: dict[str, str] = {}
        self.fail = fail

    async def get(self, key: str) -> str | None:
        if self.fail:
            raise RedisError("down")
        return self.values.get(key)

    async def set(self, key: str, value: str, ex: int | None = None) -> None:
        if self.fail:
            raise RedisError("down")
        self.values[key] = value


def _client(
    handler: Any,
) -> tuple[httpx.AsyncClient, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def wrapped(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    return httpx.AsyncClient(transport=httpx.MockTransport(wrapped)), seen


def _ok(body: str) -> Any:
    return lambda _request: httpx.Response(200, text=body)


# --- pure parsing and comparison -------------------------------------------------


def test_elements_read_an_awc_report() -> None:
    assert awc.elements(AWC_RAW) == {
        "wind": ("110", 16, None),
        "visibility": 9999,
        "temperature": 31,
        "dew_point": 24,
        "qnh": 1014,
    }


def test_elements_read_gusts_negative_temperatures_and_the_typed_form() -> None:
    raw = "METAR TGPY 301200Z 09015G22KT 4000 BR M02/M05 Q1009="
    got = awc.elements(raw)
    assert got["wind"] == ("090", 15, 22)
    assert (got["temperature"], got["dew_point"]) == (-2, -5)
    assert got["qnh"] == 1009
    assert awc.elements(TYPED)["qnh"] == 1014


def test_elements_read_variable_wind_and_leave_unkeyed_groups_empty() -> None:
    got = awc.elements("TGPY 301200Z VRB03KT CAVOK //////// Q////=")
    assert got["wind"] == ("VRB", 3, None)
    assert got["visibility"] == "CAVOK"
    assert got["temperature"] is None
    assert got["dew_point"] is None
    assert got["qnh"] is None


def test_elements_of_nothing_are_all_empty() -> None:
    assert set(awc.elements(None).values()) == {None}
    assert set(awc.elements("").values()) == {None}


def test_identical_elements_have_no_differences() -> None:
    got = awc.elements(AWC_RAW)
    assert awc.differences(got, got) == {}


def test_only_the_elements_that_disagree_are_listed() -> None:
    gms = awc.elements(TYPED.replace("Q1014", "Q1012"))
    found = awc.differences(gms, awc.elements(AWC_RAW))
    assert found == {"qnh": {"gms": 1012, "awc": 1014}}


def test_an_element_missing_on_one_side_is_a_difference() -> None:
    gms = awc.elements("METAR TGPY 301200Z 11016KT 9999 FEW019 31/24 Q////=")
    found = awc.differences(gms, awc.elements(AWC_RAW))
    assert found == {"qnh": {"gms": None, "awc": 1014}}


def test_payload_keeps_routine_metars_once_per_hour() -> None:
    newest = _report(AWC_RAW)
    older_same_hour = _report("METAR TGPY 301200Z 09010KT 9999 NSC 30/24 Q1013")
    speci = _report("SPECI TGPY 301230Z 11020KT 9999 NSC Q1014", kind="SPECI")
    reports = awc.parse_payload(_payload(newest, older_same_hour, speci), "TGPY")
    assert [r.raw for r in reports] == [AWC_RAW]
    assert reports[0].hour == HOUR
    assert reports[0].issued_at == HOUR


def test_an_empty_payload_is_no_reports() -> None:
    assert awc.parse_payload("[]", "TGPY") == []


@pytest.mark.parametrize(
    "body",
    [
        "not json",
        '{"icaoId": "TGPY"}',
        '["a string"]',
        _payload({"reportTime": "2023-03-30T12:00:00.000Z", "metarType": "METAR"}),
        _payload({**_report(), "reportTime": "2023-03-30T12:00:00"}),
        _payload({**_report(), "reportTime": "yesterday"}),
    ],
)
def test_a_malformed_payload_is_refused(body: str) -> None:
    with pytest.raises(awc.AwcFetchError) as raised:
        awc.parse_payload(body, "TGPY")
    assert raised.value.outcome == "malformed"


def test_reports_for_another_station_are_ignored() -> None:
    other = {**_report(), "icaoId": "TGPZ"}
    assert awc.parse_payload(_payload(other), "TGPY") == []


# --- fetch (mocked HTTP) ---------------------------------------------------------


async def test_the_request_names_the_client_and_asks_for_json() -> None:
    client, seen = _client(_ok("[]"))
    async with client:
        await awc.fetch_payload(client, "TGPY", 3)
    [request] = seen
    assert request.url.host == "aviationweather.gov"
    assert request.url.params["ids"] == "TGPY"
    assert request.url.params["format"] == "json"
    assert request.url.params["hours"] == "3"
    assert request.headers["user-agent"] == USER_AGENT


async def test_no_content_is_an_empty_payload() -> None:
    client, _ = _client(lambda _r: httpx.Response(204))
    async with client:
        assert await awc.fetch_payload(client, "TGPY", 3) == "[]"


@pytest.mark.parametrize(
    ("handler", "outcome"),
    [
        (lambda _r: httpx.Response(429), "rate_limited"),
        (lambda _r: httpx.Response(500), "http_error"),
        (
            lambda _r: httpx.Response(301, headers={"location": "https://x.test"}),
            "http_error",
        ),
        (
            lambda r: (_ for _ in ()).throw(httpx.ReadTimeout("slow", request=r)),
            "timeout",
        ),
        (
            lambda r: (_ for _ in ()).throw(httpx.ConnectError("no", request=r)),
            "http_error",
        ),
    ],
)
async def test_failures_are_classified_and_never_follow_redirects(
    handler: Any, outcome: str
) -> None:
    client, _ = _client(handler)
    async with client:
        with pytest.raises(awc.AwcFetchError) as raised:
            await awc.fetch_payload(client, "TGPY", 3)
    assert raised.value.outcome == outcome


def test_the_default_client_does_not_follow_redirects() -> None:
    client = awc.make_client()
    assert client.follow_redirects is False
    assert client.timeout.read == awc_settings.TIMEOUT_SECONDS


# --- database cross-check --------------------------------------------------------


@pytest.fixture
async def register_session(register_db: Engine) -> AsyncGenerator[AsyncSession]:
    engine = create_async_engine(
        register_db.url.set(drivername="postgresql+asyncpg"), poolclass=NullPool
    )
    async with AsyncSession(engine, expire_on_commit=False) as session:
        yield session
    await engine.dispose()


async def _observe(
    client: httpx.AsyncClient,
    *,
    metar_text: str | None = TYPED,
    observed_at: str = "2023-03-30T12:00:00Z",
) -> None:
    row = {**PAPER_ROW, "metar_text": metar_text}
    saved = await client.post(
        "/api/v1/eregister/observations",
        json={
            "station_id": "78958",
            "kind": "SYNOP",
            "observed_at": observed_at,
            "body": row,
        },
    )
    assert saved.status_code == 201, saved.text


async def _outcomes(session: AsyncSession) -> dict[str, tuple[str, dict]]:
    rows = await session.execute(
        text("SELECT outcome, differences, station_icao FROM awc_crosscheck")
    )
    return {r.station_icao: (r.outcome, r.differences) for r in rows}


async def _failures(session: AsyncSession) -> list[str]:
    rows = await session.execute(text("SELECT outcome FROM awc_fetch_failure"))
    return [r.outcome for r in rows]


async def test_a_matching_metar_is_recorded_as_a_match(
    staff_client: httpx.AsyncClient, register_session: AsyncSession
) -> None:
    await _observe(staff_client)
    client, _ = _client(_ok(_payload(_report())))
    async with client:
        stored = await crosscheck.run(register=register_session, client=client, now=NOW)
    assert stored == 1
    assert await _outcomes(register_session) == {"TGPY": ("match", {})}


async def test_a_different_qnh_is_a_mismatch_with_both_values(
    staff_client: httpx.AsyncClient, register_session: AsyncSession
) -> None:
    await _observe(staff_client, metar_text=TYPED.replace("Q1014", "Q1011"))
    client, _ = _client(_ok(_payload(_report())))
    async with client:
        await crosscheck.run(register=register_session, client=client, now=NOW)
    outcome, differences = (await _outcomes(register_session))["TGPY"]
    assert outcome == "mismatch"
    assert differences == {"qnh": {"gms": 1011, "awc": 1014}}


@pytest.mark.usefixtures("staff_client")
async def test_an_hour_only_awc_has_is_missing_on_our_side(
    register_session: AsyncSession,
) -> None:
    client, _ = _client(_ok(_payload(_report())))
    async with client:
        await crosscheck.run(register=register_session, client=client, now=NOW)
    assert (await _outcomes(register_session))["TGPY"][0] == "missing_gms"


async def test_an_observation_awc_lacks_is_missing_on_their_side(
    staff_client: httpx.AsyncClient, register_session: AsyncSession
) -> None:
    await _observe(staff_client)
    client, _ = _client(lambda _r: httpx.Response(204))
    async with client:
        await crosscheck.run(register=register_session, client=client, now=NOW)
    assert (await _outcomes(register_session))["TGPY"][0] == "missing_awc"


async def test_a_rejected_observation_does_not_count(
    staff_client: httpx.AsyncClient, register_session: AsyncSession
) -> None:
    await _observe(staff_client)
    await register_session.execute(
        text("UPDATE register_observations SET state = 'rejected'")
    )
    await register_session.commit()
    client, _ = _client(_ok(_payload(_report())))
    async with client:
        await crosscheck.run(register=register_session, client=client, now=NOW)
    assert (await _outcomes(register_session))["TGPY"][0] == "missing_gms"


async def test_a_malformed_payload_is_recorded_quietly_and_stores_nothing(
    staff_client: httpx.AsyncClient, register_session: AsyncSession
) -> None:
    await _observe(staff_client)
    client, _ = _client(_ok("<html>maintenance</html>"))
    async with client:
        stored = await crosscheck.run(register=register_session, client=client, now=NOW)
    assert stored == 0
    assert await _outcomes(register_session) == {}
    assert await _failures(register_session) == ["malformed"]


@pytest.mark.parametrize(
    ("handler", "outcome"),
    [
        (lambda _r: httpx.Response(429), "rate_limited"),
        (
            lambda r: (_ for _ in ()).throw(httpx.ReadTimeout("slow", request=r)),
            "timeout",
        ),
    ],
)
@pytest.mark.usefixtures("staff_client")
async def test_timeouts_and_rate_limits_are_recorded_not_retried(
    register_session: AsyncSession,
    handler: Any,
    outcome: str,
) -> None:
    client, seen = _client(handler)
    async with client:
        await crosscheck.run(register=register_session, client=client, now=NOW)
    assert len(seen) == 1
    assert await _failures(register_session) == [outcome]


async def test_a_cached_payload_saves_the_request(
    staff_client: httpx.AsyncClient, register_session: AsyncSession
) -> None:
    await _observe(staff_client)
    redis = FakeRedis()
    first, _ = _client(_ok(_payload(_report())))
    async with first:
        await crosscheck.run(
            register=register_session, client=first, redis=redis, now=NOW
        )
    second, seen = _client(_ok("[]"))
    async with second:
        await crosscheck.run(
            register=register_session, client=second, redis=redis, now=NOW
        )
    assert seen == []
    assert (await _outcomes(register_session))["TGPY"][0] == "match"


async def test_a_redis_outage_only_loses_the_cache(
    staff_client: httpx.AsyncClient, register_session: AsyncSession
) -> None:
    await _observe(staff_client)
    client, seen = _client(_ok(_payload(_report())))
    async with client:
        stored = await crosscheck.run(
            register=register_session,
            client=client,
            redis=FakeRedis(fail=True),
            now=NOW,
        )
    assert stored == 1
    assert len(seen) == 1


async def test_a_disabled_cross_check_makes_no_request(
    register_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(awc_settings, "CROSSCHECK_ENABLED", False)
    client, seen = _client(_ok(_payload(_report())))
    async with client:
        assert (
            await crosscheck.run(register=register_session, client=client, now=NOW) == 0
        )
    assert seen == []


async def test_a_rerun_updates_the_hour_instead_of_duplicating_it(
    staff_client: httpx.AsyncClient, register_session: AsyncSession
) -> None:
    client, _ = _client(_ok(_payload(_report())))
    async with client:
        await crosscheck.run(register=register_session, client=client, now=NOW)
    await _observe(staff_client)
    second, _ = _client(_ok(_payload(_report())))
    async with second:
        await crosscheck.run(register=register_session, client=second, now=NOW)
    count = await register_session.scalar(text("SELECT count(*) FROM awc_crosscheck"))
    assert count == 1
    assert (await _outcomes(register_session))["TGPY"][0] == "match"


async def test_results_are_shown_to_register_staff_with_the_source_times(
    staff_client: httpx.AsyncClient,
    register_session: AsyncSession,
) -> None:
    await _observe(staff_client, metar_text=TYPED.replace("Q1014", "Q1011"))
    client, _ = _client(_ok(_payload(_report())))
    async with client:
        await crosscheck.run(register=register_session, client=client, now=NOW)
    response = await staff_client.get(
        "/api/v1/eregister/awc-crosscheck",
        params={"outcome": "mismatch"},
    )
    assert response.status_code == 200, response.text
    assert "private, no-store" in response.headers["cache-control"]
    body = response.json()
    assert body["total"] == 1
    [row] = body["results"]
    assert row["station_icao"] == "TGPY"
    assert row["outcome"] == "mismatch"
    assert row["source"] == "aviationweather.gov"
    assert row["source_issued_at"] == "2023-03-30T12:00:00Z"
    assert row["differences"] == {"qnh": {"gms": 1011, "awc": 1014}}
    assert row["awc_raw"] == AWC_RAW
    assert body["last_failure"] is None


async def test_an_unknown_outcome_filter_is_a_client_error(
    staff_client: httpx.AsyncClient,
) -> None:
    response = await staff_client.get(
        "/api/v1/eregister/awc-crosscheck", params={"outcome": "approved"}
    )
    assert response.status_code == 422


async def test_the_listing_needs_register_access(
    staff_client: httpx.AsyncClient,
) -> None:
    app.dependency_overrides[get_browser_or_token_user] = lambda: base._user(
        superuser=False
    )
    try:
        response = await staff_client.get("/api/v1/eregister/awc-crosscheck")
    finally:
        app.dependency_overrides[get_browser_or_token_user] = lambda: base._user(
            superuser=True
        )
    assert response.status_code == 403


def test_the_window_starts_at_the_top_of_the_hour_before_the_requested_hours() -> None:
    start, end = crosscheck.window(NOW, hours=3)
    assert end == NOW
    assert start == datetime(2023, 3, 30, 10, tzinfo=UTC)


def test_the_outbound_host_is_inventoried() -> None:
    from pathlib import Path

    inventory = Path(__file__).with_name("test_outbound_http_inventory.py").read_text()
    assert '"eregister/awc.py"' in inventory


async def test_a_database_failure_is_skipped_quietly_and_never_raises(
    register_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def down(*_args: Any, **_kwargs: Any) -> dict:
        raise OSError("register database unreachable")

    monkeypatch.setattr(crosscheck, "_gms_texts", down)
    client, _ = _client(_ok(_payload(_report())))
    async with client:
        stored = await crosscheck.run(register=register_session, client=client, now=NOW)
    assert stored == 0
