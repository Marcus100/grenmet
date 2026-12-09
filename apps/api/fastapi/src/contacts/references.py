"""Tables that hold a required ``contact_id`` (ADR-0028).

A domain's per-person role row (for example ``bookings.customer``) points at a
contact and keeps no personal data of its own. Merging two contacts deletes one,
so every such table is registered here and moved to the surviving contact in the
merge's transaction. Register at import time from the domain's ``models.py``.

A table whose rows must stay unique per contact passes ``merge``: an async
function ``(session, from_id, to_id)`` that moves or folds the rows itself.
Without it the rows are simply re-pointed.

A domain that keeps a *copy* of a contact's personal data beside its role row
(``bookings.booking.booked_name`` is the name typed on one booking) passes
``erase``: an async function ``(session, contact_id)`` that clears those copies.
``erase_contact`` calls it, because blanking the contact alone would leave the
copy readable. Keeping no copy at all needs no hook.

A domain with an ``erase`` hook also registers a ``CopyCheck`` per table that
holds such a copy (``register_copy_check``): an SQL condition saying a contact
still has one, and a count of those rows. The one-off erasure backfill
(``erasure_backfill.py``) selects and verifies with them, so contacts imports no
product models (#2873). Keep each check in step with its ``erase`` hook.
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass

import sqlalchemy as sa
from sqlalchemy.ext.asyncio import AsyncSession

Merge = Callable[[AsyncSession, str, str], Awaitable[None]]
Erase = Callable[[AsyncSession, str], Awaitable[None]]


@dataclass(frozen=True)
class Reference:
    table: sa.Table
    merge: Merge | None = None
    erase: Erase | None = None


_REFERENCES: list[Reference] = []


def register(
    table: sa.Table, *, merge: Merge | None = None, erase: Erase | None = None
) -> None:
    """Add a table whose ``contact_id`` column references ``org.contact.id``."""
    if "contact_id" not in table.c:
        raise ValueError(f"{table.fullname} has no contact_id column")
    if all(ref.table is not table for ref in _REFERENCES):
        _REFERENCES.append(Reference(table, merge, erase))


def registered() -> list[sa.Table]:
    return [ref.table for ref in _REFERENCES]


def erasing() -> list[sa.Table]:
    """The tables whose rows hold an erase hook (what ``erase_all`` clears)."""
    return [ref.table for ref in _REFERENCES if ref.erase is not None]


async def move_all(session: AsyncSession, *, from_id: str, to_id: str) -> None:
    """Move every registered row from one contact to another (no commit)."""
    for ref in _REFERENCES:
        if ref.merge is not None:
            await ref.merge(session, from_id, to_id)
            continue
        await session.execute(
            sa.update(ref.table)
            .where(ref.table.c.contact_id == from_id)
            .values(contact_id=to_id)
        )


async def erase_all(session: AsyncSession, *, contact_id: str) -> None:
    """Clear every registered domain's copy of one contact's personal data.

    No commit: it runs inside the erasure's transaction, so a domain that
    refuses takes the blanking down with it rather than leaving a copy behind.
    """
    for ref in _REFERENCES:
        if ref.erase is not None:
            await ref.erase(session, contact_id)


HoldsCopy = Callable[[sa.ColumnElement[str]], sa.ColumnElement[bool]]
CountCopies = Callable[[AsyncSession, list[str]], Awaitable[int]]


@dataclass(frozen=True)
class CopyCheck:
    """Rows of one table that still copy a contact's personal data.

    ``holds(contact_id)`` is an SQL condition, true while the contact whose id is in
    ``contact_id`` (a column) still has such a row; ``count(session, ids)`` counts
    those rows for some contacts. ``name`` is the count's key in the backfill result.
    """

    name: str
    holds: HoldsCopy
    count: CountCopies


_COPY_CHECKS: dict[str, CopyCheck] = {}


def register_copy_check(check: CopyCheck) -> None:
    """Add a copy check; registering the same check again is a no-op."""
    existing = _COPY_CHECKS.get(check.name)
    if existing is not None and existing is not check:
        raise ValueError(f"copy check {check.name!r} is already registered")
    _COPY_CHECKS[check.name] = check


def copy_checks() -> tuple[CopyCheck, ...]:
    return tuple(_COPY_CHECKS.values())
