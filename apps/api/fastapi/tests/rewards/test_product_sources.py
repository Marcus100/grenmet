"""Products install their reward sources and badges (#2873): rewards imports none."""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings import rewards_source as bookings_rewards
from src.events import rewards_sources as events_rewards
from src.rewards import badges, sources, summary
from src.rewards.schemas import BadgeKey
from tests.factories import make_user


def test_events_and_bookings_install_their_readers_and_badges() -> None:
    # src.database ran every manifest's registrations when the app was imported.
    # Without them the summary would read these sources from the ledger, silently.
    assert summary.DIRECT_READERS[sources.EVENTS_ADMISSION] is events_rewards.admissions
    assert (
        summary.DIRECT_READERS[sources.BOOKINGS_COMPLETED] is bookings_rewards.completed
    )
    assert badges._counters[BadgeKey.VERIFIED_ATTENDEE] is events_rewards.attended
    assert badges._counters[BadgeKey.VERIFIED_PURCHASER] is events_rewards.purchased


def test_a_reader_for_an_unknown_source_is_refused() -> None:
    with pytest.raises(ValueError, match="not a qualifying source"):
        summary.register_reader("events.unknown", events_rewards.admissions)


def test_only_product_badges_take_a_counter() -> None:
    with pytest.raises(ValueError, match="not a product badge"):
        badges.register_counter(BadgeKey.VERIFIED_ORGANISER, events_rewards.attended)


async def test_a_badge_without_its_product_is_unavailable(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(badges, "_counters", {})
    user = await make_user(db_async)

    result = {b.key: b for b in await badges.badges_for(db_async, user.id)}

    assert result[BadgeKey.VERIFIED_ORGANISER].available
    for key in badges.PRODUCT_BADGES:
        assert not result[key].available
        assert not result[key].earned
        assert result[key].count == 0
