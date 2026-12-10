"""Name, title and email edits leave one audit row each (#2906 slice 2).

The row sits under the account (``entity_type`` ``account``), names the actor, and
marks every value sensitive so a reader without ``audit.view_sensitive`` sees it
masked. An edit that changes nothing writes nothing.
"""

from sqlalchemy import select

from src.audit.models import AuditEntry
from src.auth.schemas import AccountProfileUpdate, UserUpdateMe
from src.auth.service import update_account_profile, update_user_me
from tests.factories import make_user
from tests.utils.utils import random_email


async def _rows(db, user, record_type):
    return list(
        (
            await db.scalars(
                select(AuditEntry).where(
                    AuditEntry.entity_type == "account",
                    AuditEntry.entity_id == str(user.id),
                    AuditEntry.record_type == record_type,
                )
            )
        ).all()
    )


async def test_profile_name_edit_is_audited_and_sensitive(db_async):
    user = await make_user(db_async)
    old_first = user.first_name
    await update_account_profile(
        session=db_async,
        user=user,
        profile_in=AccountProfileUpdate(first_name="Ada", middle_name="Jane"),
    )
    rows = await _rows(db_async, user, "account_profile")
    assert len(rows) == 1
    assert rows[0].actor_user_id == user.id
    by_field = {c["field"]: c for c in rows[0].changes}
    assert set(by_field) == {"first_name", "middle_name"}
    assert by_field["first_name"]["old"] == old_first
    assert by_field["first_name"]["new"] == "Ada"
    assert all(c["sensitive"] for c in rows[0].changes)


async def test_profile_save_that_changes_nothing_writes_no_row(db_async):
    user = await make_user(db_async)
    await update_account_profile(
        session=db_async,
        user=user,
        profile_in=AccountProfileUpdate(first_name=user.first_name),
    )
    assert await _rows(db_async, user, "account_profile") == []


async def test_phone_is_not_copied_into_the_profile_row(db_async):
    user = await make_user(db_async)
    await update_account_profile(
        session=db_async,
        user=user,
        profile_in=AccountProfileUpdate(phone="+14735550123"),
    )
    assert await _rows(db_async, user, "account_profile") == []


async def test_email_change_is_audited_and_sensitive(db_async):
    user = await make_user(db_async)
    old = user.email
    new = random_email()
    await update_user_me(
        session=db_async,
        current_user=user,
        user_in=UserUpdateMe(email=new, current_password="password123"),
    )
    rows = await _rows(db_async, user, "account_email")
    assert len(rows) == 1
    (change,) = rows[0].changes
    assert change["field"] == "email"
    assert (change["old"], change["new"]) == (old, new)
    assert change["sensitive"] is True


async def test_me_update_of_name_is_audited_without_email_row(db_async):
    user = await make_user(db_async)
    await update_user_me(
        session=db_async,
        current_user=user,
        user_in=UserUpdateMe(first_name="Grace"),
    )
    assert len(await _rows(db_async, user, "account_profile")) == 1
    assert await _rows(db_async, user, "account_email") == []
