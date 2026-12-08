"""Products register what still copies an erased contact (#2873)."""

import pytest
import sqlalchemy as sa

from src.contacts import references


def test_bookings_and_events_register_their_copy_checks() -> None:
    # Registered when the product models are imported (with src.database).
    assert {check.name for check in references.copy_checks()} == {
        "booking_rows",
        "booking_event_rows",
        "order_rows",
    }


def test_a_check_name_holds_one_check(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(references, "_COPY_CHECKS", {})

    async def count(_session: object, _ids: list[str]) -> int:
        return 0

    check = references.CopyCheck("demo", holds=lambda _id: sa.true(), count=count)
    references.register_copy_check(check)
    references.register_copy_check(check)

    assert references.copy_checks() == (check,)
    with pytest.raises(ValueError, match="already registered"):
        references.register_copy_check(
            references.CopyCheck("demo", holds=lambda _id: sa.true(), count=count)
        )
