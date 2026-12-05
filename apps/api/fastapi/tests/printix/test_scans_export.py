"""Printix scan-log CSV export: short-lived batches, no connection held (#2700).

The export reads one batch of rows on a session of its own, closes it, and only
then sends the batch, so a slow download keeps no pool connection. The bytes are
the same as the earlier single-cursor export for a scan log that does not change
while it is read: ``GOLDEN`` was captured from that implementation.
"""

import uuid
from datetime import datetime, timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.database import async_engine
from src.printix import analytics as analytics_module
from src.printix.models import PrintixEvent, PrintixPairing, PrintixScanLog
from tests.test_stream_releases_session import get, watch

from .org_support import ORG, _org_header, _organiser, _sign_in
from .support import make_pairing, make_ticket

pytestmark = pytest.mark.usefixtures("db_async")

HEADER = "time,gate,printed_number,outcome,entry,offline\r\n"
#: 26 December 2026, 22:00 UTC: 18:00 on the Grenada clock.
T0 = datetime(2026, 12, 26, 22, 0, 0)

GOLDEN = (
    HEADER
    + '2026-12-26T17:59:30-04:00,"North, gate",003,admitted,scanned,yes\r\n'
    + '2026-12-26T18:00:00-04:00,"North, gate",002,admitted,scanned,no\r\n'
    + "2026-12-26T18:00:00-04:00,Gate A,001,admitted,scanned,no\r\n"
    + '2026-12-26T18:00:00-04:00,"North, gate",001,already_admitted,typed,no\r\n'
    + "2026-12-26T18:00:00-04:00,Gate A,,unknown,scanned,no\r\n"
    + "2026-12-26T18:05:00-04:00,Gate A,900,void,scanned,no\r\n"
    + "2026-12-26T18:05:00-04:00,Gate A,'=1+1,admitted,scanned,no\r\n"
    + '2026-12-26T19:00:00-04:00,"North, gate",,event_closed,scanned,no\r\n'
    + "# end,8 rows\r\n"
)


def _id(number: int) -> uuid.UUID:
    return uuid.UUID(int=number)


async def _headers(db: AsyncSession, org: Any) -> dict[str, str]:
    user = await _organiser(db, org, "printix-organiser")
    return {**await _sign_in(db, user), **_org_header(org)}


def _path(event: PrintixEvent) -> str:
    return f"{ORG}/events/{event.id}/scans/export"


async def _scan(
    db: AsyncSession,
    pairing: PrintixPairing,
    number: int,
    at: datetime,
    *,
    outcome: str = "admitted",
    ticket: Any = None,
    typed: bool = False,
    offline_at: datetime | None = None,
) -> None:
    """One scan-log row with a chosen id, so ties on the time have a known order."""
    db.add(
        PrintixScanLog(
            id=_id(number),
            pairing_id=pairing.id,
            ticket_id=ticket.id if ticket is not None else None,
            outcome=outcome,
            value="x",
            typed=typed,
            scanned_at=at,
            offline_scanned_at=offline_at,
            client_ref=uuid.uuid4() if offline_at else None,
        )
    )
    await db.commit()


async def _golden_log(db: AsyncSession, event: PrintixEvent) -> None:
    """Eight scans on two gates, inserted out of order: four share one second, two
    share one half second, and one was made offline before all of them."""
    gate_a, _ = await make_pairing(db, event, gate="Gate A")
    north, _ = await make_pairing(db, event, gate="North, gate")
    one = await make_ticket(db, event, "001", "BARCODE-001")
    two = await make_ticket(db, event, "002", "BARCODE-002")
    three = await make_ticket(db, event, "003", "BARCODE-003")
    void = await make_ticket(db, event, "900", "BARCODE-900", status="void")
    formula = await make_ticket(db, event, "=1+1", "BARCODE-FORMULA")
    half = T0 + timedelta(minutes=5, microseconds=500_000)
    await _scan(db, north, 6, T0 + timedelta(hours=1), outcome="event_closed")
    await _scan(db, gate_a, 5, T0, ticket=one)
    await _scan(db, gate_a, 9, T0, outcome="unknown")
    await _scan(db, north, 2, T0, ticket=two)
    await _scan(db, gate_a, 4, half, ticket=formula)
    await _scan(db, north, 7, T0, outcome="already_admitted", ticket=one, typed=True)
    await _scan(db, gate_a, 3, half, outcome="void", ticket=void)
    await _scan(
        db,
        north,
        1,
        T0 + timedelta(minutes=30),
        ticket=three,
        offline_at=T0 - timedelta(seconds=30),
    )


async def _plain_log(
    db: AsyncSession, event: PrintixEvent, rows: int
) -> PrintixPairing:
    """``rows`` admissions a minute apart, ids in time order."""
    pairing, _ = await make_pairing(db, event, gate="Gate A")
    for index in range(rows):
        await _scan(db, pairing, index + 1, T0 + timedelta(minutes=index))
    return pairing


def _times(body: str) -> list[str]:
    """The clock time (HH:MM) of each data row."""
    return [
        line[11:16]
        for line in body.splitlines()
        if not line.startswith(("time,", "# end"))
    ]


@pytest.mark.parametrize("batch", [1, 3, 4, 8, 500])
async def test_the_bytes_match_the_single_cursor_export_at_every_batch_size(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    world: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    batch: int,
) -> None:
    """Ties on the time straddle a batch boundary at sizes 1, 3 and 4; at 4 and 8 the
    log is a whole number of batches."""
    await _golden_log(db_async, world["ev_a"])
    monkeypatch.setattr(analytics_module, "EXPORT_BATCH", batch)
    headers = await _headers(db_async, world["org_a"])

    response = await async_client.get(_path(world["ev_a"]), headers=headers)

    assert response.status_code == 200
    assert response.content == GOLDEN.encode()


async def test_no_connection_is_held_while_a_batch_is_sent(
    db_async: AsyncSession, world: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    await _golden_log(db_async, world["ev_a"])
    monkeypatch.setattr(analytics_module, "EXPORT_BATCH", 3)
    headers = await _headers(db_async, world["org_a"])
    # The test's own session would otherwise count as a connection in use.
    await db_async.close()

    with watch(async_engine) as main:
        sent = await get(_path(world["ev_a"]), headers, lambda: main.now)

    assert sent.status == 200
    assert sent.body == GOLDEN.encode()
    # Sign-in, the checks and each of the three batches took a connection...
    assert main.peak == 1
    # ...and it was back in the pool every time a piece of the file left: the
    # header row, three batches, the end line and the closing empty piece.
    assert len(sent.held_during_body) >= 5
    assert set(sent.held_during_body) == {0}


async def test_an_empty_log_is_a_header_and_the_end_line_with_no_connection_held(
    db_async: AsyncSession, world: dict[str, Any]
) -> None:
    headers = await _headers(db_async, world["org_a"])
    await db_async.close()

    with watch(async_engine) as main:
        sent = await get(_path(world["ev_a"]), headers, lambda: main.now)

    assert sent.status == 200
    assert sent.body == (HEADER + "# end,0 rows\r\n").encode()
    assert main.peak == 1
    assert set(sent.held_during_body) == {0}


async def test_refusals_are_whole_error_responses_with_no_connection_held(
    db_async: AsyncSession, world: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Sign-in, the permission, the event lookup and the size check all run before
    the first byte, so each refusal is an error response, never a cut-off file."""
    await _plain_log(db_async, world["ev_a"], 3)
    organiser = await _headers(db_async, world["org_a"])
    member = await _organiser(db_async, world["org_a"], None)
    no_key = {**await _sign_in(db_async, member), **_org_header(world["org_a"])}
    await db_async.close()

    with watch(async_engine) as main:

        def held() -> int:
            return main.now

        signed_out = await get(_path(world["ev_a"]), {}, held)
        without_key = await get(_path(world["ev_a"]), no_key, held)
        foreign = await get(_path(world["ev_b"]), organiser, held)
        monkeypatch.setattr(analytics_module, "EXPORT_MAX_ROWS", 2)
        too_big = await get(_path(world["ev_a"]), organiser, held)

    assert signed_out.status == 401
    assert without_key.status == 403
    assert foreign.status == 404
    assert too_big.status == 413
    assert b"more than the 2" in too_big.body
    for refusal in (signed_out, without_key, foreign, too_big):
        assert b"time,gate" not in refusal.body
        assert refusal.body.startswith(b"{")
        assert refusal.held_during_body
        assert set(refusal.held_during_body) == {0}


async def test_scans_made_during_the_export_cause_no_duplicate_and_no_gap(
    db_async: AsyncSession, world: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """The consistency rule. Every scan that was in the log when the export began
    is in the file exactly once, in order. A scan recorded meanwhile is in the file
    only when it sorts after the last row already read: a live scan does, an
    offline scan synced late with an earlier gate time does not."""
    pairing = await _plain_log(db_async, world["ev_a"], 5)
    monkeypatch.setattr(analytics_module, "EXPORT_BATCH", 2)

    stream = analytics_module.stream_scans_csv(world["ev_a"].id)
    pieces = [await anext(stream), await anext(stream)]
    assert _times("".join(pieces)) == ["18:00", "18:01"]
    # Synced late: happened at the gate before the rows already sent.
    await _scan(
        db_async,
        pairing,
        100,
        T0 + timedelta(hours=3),
        offline_at=T0 - timedelta(minutes=10),
    )
    # Scanned in the same second as a row already sent, with an id that sorts
    # before it: behind the last row read, so left out.
    await _scan(db_async, pairing, 0, T0 + timedelta(minutes=1))
    # A live scan at the gate now, and one inside the part not read yet.
    await _scan(db_async, pairing, 101, T0 + timedelta(minutes=9))
    await _scan(db_async, pairing, 102, T0 + timedelta(minutes=2, seconds=30))
    pieces += [piece async for piece in stream]

    body = "".join(pieces)
    assert _times(body) == [
        "18:00",
        "18:01",
        "18:02",
        "18:02",
        "18:03",
        "18:04",
        "18:09",
    ]
    assert body.endswith("# end,7 rows\r\n")


async def test_a_log_that_outgrows_the_row_cap_mid_export_is_cut_short(
    db_async: AsyncSession, world: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """The size check refuses a log over the cap before the first byte. A log that
    passes it and then grows stops at the cap with no end line, which is how the
    organiser screen already knows a file was cut short."""
    pairing = await _plain_log(db_async, world["ev_a"], 4)
    monkeypatch.setattr(analytics_module, "EXPORT_BATCH", 3)
    monkeypatch.setattr(analytics_module, "EXPORT_MAX_ROWS", 5)

    stream = analytics_module.stream_scans_csv(world["ev_a"].id)
    pieces = [await anext(stream), await anext(stream)]
    for index in range(4, 8):
        await _scan(db_async, pairing, index + 1, T0 + timedelta(minutes=index))
    pieces += [piece async for piece in stream]

    body = "".join(pieces)
    assert _times(body) == ["18:00", "18:01", "18:02", "18:03", "18:04"]
    assert analytics_module.END_MARKER_PREFIX not in body


async def test_a_log_of_exactly_the_row_cap_is_complete(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    world: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _plain_log(db_async, world["ev_a"], 5)
    monkeypatch.setattr(analytics_module, "EXPORT_BATCH", 3)
    monkeypatch.setattr(analytics_module, "EXPORT_MAX_ROWS", 5)
    headers = await _headers(db_async, world["org_a"])

    response = await async_client.get(_path(world["ev_a"]), headers=headers)

    assert response.status_code == 200
    assert len(_times(response.text)) == 5
    assert response.text.endswith("# end,5 rows\r\n")


async def test_an_export_past_the_time_cap_is_cut_short_without_the_end_line(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    world: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _plain_log(db_async, world["ev_a"], 7)
    monkeypatch.setattr(analytics_module, "EXPORT_BATCH", 2)
    monkeypatch.setattr(analytics_module, "EXPORT_MAX_SECONDS", 25)
    # Ten seconds pass between one reading of the clock and the next: the start,
    # then one reading before each batch. The third batch is past the cap.
    readings = iter(range(0, 1000, 10))
    monkeypatch.setattr(analytics_module, "_clock", lambda: float(next(readings)))
    headers = await _headers(db_async, world["org_a"])

    response = await async_client.get(_path(world["ev_a"]), headers=headers)

    assert response.status_code == 200
    assert _times(response.text) == ["18:00", "18:01", "18:02", "18:03"]
    assert analytics_module.END_MARKER_PREFIX not in response.text


async def test_an_export_inside_the_time_cap_is_complete(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    world: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _plain_log(db_async, world["ev_a"], 7)
    monkeypatch.setattr(analytics_module, "EXPORT_BATCH", 2)
    monkeypatch.setattr(analytics_module, "EXPORT_MAX_SECONDS", 1000)
    readings = iter(range(0, 1000, 10))
    monkeypatch.setattr(analytics_module, "_clock", lambda: float(next(readings)))
    headers = await _headers(db_async, world["org_a"])

    response = await async_client.get(_path(world["ev_a"]), headers=headers)

    assert len(_times(response.text)) == 7
    assert response.text.endswith("# end,7 rows\r\n")
