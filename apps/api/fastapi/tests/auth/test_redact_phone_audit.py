"""A deleted account's phone history in the HR audit log is redacted (#3532)."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit.models import AuditEntry
from src.auth import service, usernames
from tests.factories import make_user

MARK = usernames.REDACTED


async def _add(
    db: AsyncSession,
    user_id: uuid.UUID,
    record_type: str,
    changes: list[dict[str, object]],
) -> uuid.UUID:
    entry = AuditEntry(
        entity_type="employee",
        entity_id=str(user_id),
        record_type=record_type,
        record_id=str(user_id),
        action="updated",
        actor_user_id=user_id,
        changes=changes,
    )
    db.add(entry)
    await db.commit()
    return entry.id


def _change(field: str, old: object, new: object) -> dict[str, object]:
    return {"field": field, "old": old, "new": new, "sensitive": True}


async def _changes(db: AsyncSession, entry_id: uuid.UUID) -> list[dict[str, object]]:
    db.expire_all()
    row = await db.scalar(select(AuditEntry).where(AuditEntry.id == entry_id))
    assert row is not None
    return list(row.changes)


async def test_deletion_redacts_phone_numbers_and_keeps_other_fields(
    db_async: AsyncSession,
) -> None:
    user = await make_user(db_async)
    user_id = user.id
    account = await _add(
        db_async,
        user_id,
        "account_contact",
        [_change("contact_phone", "+14735550101", "+14735550102")],
    )
    profile = await _add(
        db_async,
        user_id,
        "user_profile",
        [
            _change("phone", "+14735550103", "+14735550104"),
            _change("date_of_birth", "1990-01-01", "1990-01-02"),
        ],
    )
    other = await make_user(db_async)
    others = await _add(
        db_async,
        other.id,
        "account_contact",
        [_change("contact_phone", "+14735550199", "+14735550198")],
    )

    await service.delete_user(session=db_async, user=user)

    (contact,) = await _changes(db_async, account)
    assert (contact["field"], contact["old"], contact["new"]) == (
        "contact_phone",
        MARK,
        MARK,
    )
    phone, born = await _changes(db_async, profile)
    assert (phone["old"], phone["new"]) == (MARK, MARK)
    assert (born["old"], born["new"]) == ("1990-01-01", "1990-01-02")
    # The other person's row is untouched.
    assert (await _changes(db_async, others))[0]["old"] == "+14735550199"
    # The rows themselves stay, with their actor.
    rows = (
        await db_async.scalars(
            select(AuditEntry).where(AuditEntry.entity_id == str(user_id))
        )
    ).all()
    assert {r.record_type for r in rows} >= {"account_contact", "user_profile"}
    leaked = [
        c
        for r in rows
        for c in r.changes
        if str(c.get("old")).startswith("+1473")
        or str(c.get("new")).startswith("+1473")
    ]
    assert leaked == []


async def test_redacting_twice_changes_nothing_more(db_async: AsyncSession) -> None:
    user = await make_user(db_async)
    await _add(
        db_async,
        user.id,
        "account_contact",
        [_change("contact_phone", "+14735550101", None)],
    )
    assert await service.redact_phone_audit(db_async, user_id=user.id) == 1
    assert await service.redact_phone_audit(db_async, user_id=user.id) == 0
