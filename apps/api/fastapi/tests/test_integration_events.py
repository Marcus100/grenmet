"""Typed integration events (#2886): declared, validated, handled once."""

import traceback
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from pydantic import ConfigDict, ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src import integration_events, outbox
from src.domain_manifest import Domain, EventConsumer, EventDef
from src.domains import DOMAINS
from src.integration_events import (
    EventCatalogue,
    EventCatalogueError,
    EventReceipt,
    IntegrationEvent,
    UndeclaredEvent,
)
from src.models import BaseModel
from src.outbox import Outbox, OutboxStatus

HANDLED: list[IntegrationEvent] = []


class Reading(BaseModel):
    station: str
    rain_mm: float


class Other(BaseModel):
    station: str


async def record(session: AsyncSession, event: IntegrationEvent) -> None:
    """Consumer used by these tests: remembers what it was given."""
    del session
    HANDLED.append(event)


async def fail(session: AsyncSession, event: IntegrationEvent) -> None:
    del session, event
    raise RuntimeError("consumer is down")


_SCHEMA = f"{__name__}:Reading"


def _catalogue(handler: str = "record") -> tuple[EventCatalogue, str, str]:
    """A publisher and one consumer with fresh names, so rows never collide."""
    suffix = uuid.uuid4().hex[:8]
    publisher = f"pub{suffix}"
    event = f"{publisher}.rain_measured"
    domains = (
        Domain(name=publisher, events=(EventDef(event, _SCHEMA),)),
        Domain(
            name=f"sub{suffix}",
            consumes=(EventConsumer(event, f"{__name__}:{handler}"),),
        ),
    )
    return EventCatalogue.from_domains(domains), publisher, event


# --- The catalogue --------------------------------------------------------------


def test_the_live_manifests_form_a_valid_catalogue() -> None:
    events = EventCatalogue.from_domains(DOMAINS)
    for declared in events.events.values():
        integration_events.resolve_schema(declared.schema)
    integration_events.install(events)


def test_event_names_may_have_more_than_one_part() -> None:
    events = EventCatalogue.from_domains(
        (
            Domain(
                name="met", events=(EventDef("met.aerodrome_warning.issued", _SCHEMA),)
            ),
        )
    )
    assert "met.aerodrome_warning.issued" in events.events


@pytest.mark.parametrize(
    ("domains", "message"),
    [
        (
            (Domain(name="wx", events=(EventDef("ops.rain", _SCHEMA),)),),
            "start with 'wx.'",
        ),
        (
            (Domain(name="wx", events=(EventDef("wx.Rain-Fell", _SCHEMA),)),),
            "<what_happened>",
        ),
        (
            (
                Domain(
                    name="wx",
                    events=(EventDef("wx.rain", _SCHEMA), EventDef("wx.rain", _SCHEMA)),
                ),
            ),
            "declared twice",
        ),
        (
            (Domain(name="ops", consumes=(EventConsumer("wx.rain", "m:f"),)),),
            "no module declares",
        ),
        (
            (
                Domain(
                    name="wx",
                    events=(EventDef("wx.rain", _SCHEMA),),
                    consumes=(EventConsumer("wx.rain", "m:f"),),
                ),
            ),
            "its own event",
        ),
        (
            (
                Domain(name="wx", events=(EventDef("wx.rain", _SCHEMA),)),
                Domain(
                    name="ops",
                    consumes=(
                        EventConsumer("wx.rain", "m:f"),
                        EventConsumer("wx.rain", "m:g"),
                    ),
                ),
            ),
            "twice",
        ),
        (
            (Domain(name="wx", events=(EventDef("wx.rain", _SCHEMA, version=0),)),),
            "version",
        ),
    ],
)
def test_manifests_that_do_not_fit_are_refused(
    domains: tuple[Domain, ...], message: str
) -> None:
    with pytest.raises(EventCatalogueError, match=message):
        EventCatalogue.from_domains(domains)


def test_a_schema_must_be_a_pydantic_model() -> None:
    with pytest.raises(EventCatalogueError, match="not a pydantic model"):
        integration_events.resolve_schema(f"{__name__}:record")


def test_one_occurrence_has_one_id() -> None:
    first = integration_events.event_id("wx.rain", "obs-1")
    assert first == integration_events.event_id("wx.rain", "obs-1")
    assert first != integration_events.event_id("wx.rain", "obs-2")
    assert first != integration_events.event_id("wx.snow", "obs-1")


# --- Publishing -----------------------------------------------------------------


async def test_a_publisher_cannot_emit_an_undeclared_event(
    db_async: AsyncSession,
) -> None:
    events, publisher, event = _catalogue()
    with pytest.raises(UndeclaredEvent):
        await integration_events.publish(
            db_async,
            publisher=publisher,
            event=f"{publisher}.never_declared",
            data={"station": "78958", "rain_mm": 1},
            key="k",
            events=events,
        )
    # Another module cannot emit it either.
    with pytest.raises(UndeclaredEvent):
        await integration_events.publish(
            db_async,
            publisher="someone_else",
            event=event,
            data={"station": "78958", "rain_mm": 1},
            key="k",
            events=events,
        )


async def test_payloads_are_validated_against_the_declared_schema(
    db_async: AsyncSession,
) -> None:
    events, publisher, event = _catalogue()
    with pytest.raises(ValidationError):
        await integration_events.publish(
            db_async,
            publisher=publisher,
            event=event,
            data={"station": "78958", "rain_mm": "a lot"},
            key="k",
            events=events,
        )
    with pytest.raises(TypeError, match="takes Reading"):
        await integration_events.publish(
            db_async,
            publisher=publisher,
            event=event,
            data=Other(station="78958"),
            key="k",
            events=events,
        )
    count = await db_async.scalar(
        select(func.count())
        .select_from(Outbox)
        .where(Outbox.topic.like(f"event:%:{event}"))
    )
    assert count == 0


async def test_publishing_one_occurrence_twice_adds_one_row_per_consumer(
    db_async: AsyncSession,
) -> None:
    events, publisher, event = _catalogue()
    ids = [
        await integration_events.publish(
            db_async,
            publisher=publisher,
            event=event,
            data=Reading(station="78958", rain_mm=2.5),
            key="obs-1",
            events=events,
        )
        for _ in range(2)
    ]
    await db_async.commit()
    assert ids[0] == ids[1]
    rows = (
        await db_async.scalars(select(Outbox).where(Outbox.topic.like(f"%:{event}")))
    ).all()
    assert [row.topic for row in rows] == [events.routes[0].topic]
    assert rows[0].payload["data"] == {"station": "78958", "rain_mm": 2.5}
    assert rows[0].payload["version"] == 1


# --- Consuming ------------------------------------------------------------------


async def test_a_consumer_receiving_the_same_event_twice_changes_nothing(
    db_async: AsyncSession,
) -> None:
    events, publisher, event = _catalogue()
    integration_events.install(events)
    topic = events.routes[0].topic
    HANDLED.clear()

    first = await integration_events.publish(
        db_async,
        publisher=publisher,
        event=event,
        data=Reading(station="78958", rain_mm=2.5),
        key="obs-1",
        events=events,
    )
    await db_async.commit()
    row = await db_async.scalar(select(Outbox).where(Outbox.topic == topic))
    assert row is not None
    payload = dict(row.payload)
    assert await outbox.drain(db_async, only_topics={topic}) == 1

    # The same event arrives again on a second row (a replay after the first row
    # was purged, or a publisher retry with a new dedupe key).
    assert await outbox.enqueue(
        db_async, topic=topic, payload=payload, dedupe_key=f"{first}:again"
    )
    await db_async.commit()
    assert await outbox.drain(db_async, only_topics={topic}) == 1

    assert len(HANDLED) == 1
    handled = HANDLED[0]
    assert handled.id == first
    assert handled.name == event
    assert handled.publisher == publisher
    assert isinstance(handled.data, Reading)
    assert handled.data.rain_mm == 2.5
    receipts = await db_async.scalar(
        select(func.count())
        .select_from(EventReceipt)
        .where(EventReceipt.event_id == first)
    )
    assert receipts == 1


async def test_a_failed_handler_leaves_no_receipt_and_is_retried(
    db_async: AsyncSession,
) -> None:
    events, publisher, event = _catalogue(handler="fail")
    integration_events.install(events)
    topic = events.routes[0].topic

    identifier = await integration_events.publish(
        db_async,
        publisher=publisher,
        event=event,
        data=Reading(station="78958", rain_mm=0),
        key="obs-1",
        events=events,
    )
    await db_async.commit()
    assert await outbox.drain(db_async, only_topics={topic}) == 0

    row = await db_async.scalar(
        select(Outbox)
        .where(Outbox.topic == topic)
        .execution_options(populate_existing=True)
    )
    assert row is not None
    assert row.status == OutboxStatus.PENDING.value
    assert row.attempts == 1
    receipt = await db_async.scalar(
        select(EventReceipt).where(EventReceipt.event_id == identifier)
    )
    assert receipt is None


async def test_an_erased_payload_is_dead_at_once(db_async: AsyncSession) -> None:
    events, _, _ = _catalogue()
    integration_events.install(events)
    topic = events.routes[0].topic
    assert await outbox.enqueue(db_async, topic=topic, payload={}, dedupe_key="x")
    await db_async.commit()
    assert await outbox.drain(db_async, only_topics={topic}) == 0
    row = await db_async.scalar(
        select(Outbox)
        .where(Outbox.topic == topic)
        .execution_options(populate_existing=True)
    )
    assert row is not None
    assert row.status == OutboxStatus.DEAD.value


async def test_a_payload_that_no_longer_fits_never_carries_its_values(
    db_async: AsyncSession,
) -> None:
    """The outbox logs a failure with its traceback; a ValidationError quotes the
    payload, so the TerminalFailure must not chain it (ADR-0037)."""
    events, _, event = _catalogue()
    integration_events.install(events)
    topic = events.routes[0].topic
    secret = "person@example.com"
    message = outbox.OutboxMessage(
        id=uuid.uuid4(),
        organisation_id=None,
        topic=topic,
        payload={
            "id": str(uuid.uuid4()),
            "name": event,
            "version": 1,
            "publisher": "x",
            "occurred_at": "2026-12-07T12:00:00",
            "data": {"station": secret, "rain_mm": "not a number"},
        },
        dedupe_key="x",
        attempts=0,
    )
    with pytest.raises(outbox.TerminalFailure) as caught:
        await integration_events._deliver(db_async, message)
    failure = caught.value
    assert failure.__cause__ is None
    assert failure.__suppress_context__
    assert "ValidationError" in str(failure)
    rendered = "".join(traceback.format_exception(failure))
    assert secret not in rendered
    assert "not a number" not in rendered


class Dated(BaseModel):
    model_config = ConfigDict(strict=True)

    day: date
    reading: uuid.UUID


async def test_a_strict_schema_round_trips_through_the_outbox(
    db_async: AsyncSession,
) -> None:
    """publish stores JSON; delivery reads it back in JSON mode, so a strict
    schema's dates and UUIDs still fit."""
    suffix = uuid.uuid4().hex[:8]
    publisher = f"pub{suffix}"
    event = f"{publisher}.day_closed"
    events = EventCatalogue.from_domains(
        (
            Domain(name=publisher, events=(EventDef(event, f"{__name__}:Dated"),)),
            Domain(
                name=f"sub{suffix}",
                consumes=(EventConsumer(event, f"{__name__}:record"),),
            ),
        )
    )
    integration_events.install(events)
    topic = events.routes[0].topic
    HANDLED.clear()
    reading = uuid.uuid4()
    await integration_events.publish(
        db_async,
        publisher=publisher,
        event=event,
        data=Dated(day=date(2026, 12, 7), reading=reading),
        key="day-1",
        events=events,
    )
    await db_async.commit()
    assert await outbox.drain(db_async, only_topics={topic}) == 1
    assert len(HANDLED) == 1
    assert HANDLED[0].data == Dated(day=date(2026, 12, 7), reading=reading)


async def test_an_aware_time_is_stored_as_naive_utc(db_async: AsyncSession) -> None:
    events, publisher, event = _catalogue()
    await integration_events.publish(
        db_async,
        publisher=publisher,
        event=event,
        data=Reading(station="78958", rain_mm=1),
        key="obs-1",
        occurred_at=datetime(2026, 12, 7, 8, 0, tzinfo=timezone(timedelta(hours=-4))),
        events=events,
    )
    await db_async.commit()
    row = await db_async.scalar(select(Outbox).where(Outbox.topic.like(f"%:{event}")))
    assert row is not None
    assert row.payload["occurred_at"] == "2026-12-07T12:00:00"
