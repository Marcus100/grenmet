"""Usernames people choose for themselves (#2680).

Rules (owner decision, 4 Dec 2026):

* 3 to 30 characters: lower-case letters, digits, dots and underscores; the first is a
  letter; no two dots in a row. Input is trimmed and lower-cased before it is checked.
* Unique ignoring case (a unique index on ``lower(username)`` is the last word).
* Reserved words are refused, and so is the ``deleted-`` placeholder form.
* The first choice is free. One self-serve change is allowed within 14 days of the
  first choice; after that only an administrator holding ``user.username.change``
  can change it, through an audited route.
* An old name is held for 90 days so nobody else can take it.

Accounts that exist already, and every new sign-up, have ``username_chosen_at`` null:
they keep their name and have one free choice. The server decides; the web app only
mirrors the state.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit import service as audit
from src.auth import placeholders
from src.auth.models import HeldUsername, User
from src.exceptions import AppException
from src.utils.datetime import utc_now

MIN_LENGTH = 3
MAX_LENGTH = 30
HOLD_DAYS = 90
CHANGE_WINDOW_DAYS = 14
SUGGESTION_COUNT = 5

_FORMAT = re.compile(r"^[a-z][a-z0-9._]{2,29}$")

#: Names nobody may choose. A name is also refused when it equals one of these once the
#: dots and underscores are removed, so ``ad.min`` and ``sup_port`` do not slip past.
RESERVED: frozenset[str] = frozenset(
    {
        "abuse",
        "access",
        "account",
        "accounts",
        "admin",
        "administrator",
        "anonymous",
        "api",
        "auth",
        "barrels",
        "barrelsgd",
        "billing",
        "bookings",
        "contact",
        "deleted",
        "events",
        "gaa",
        "gms",
        "grenada",
        "help",
        "hostmaster",
        "info",
        "login",
        "logout",
        "mail",
        "me",
        "moderator",
        "noreply",
        "null",
        "official",
        "owner",
        "postmaster",
        "root",
        "security",
        "signin",
        "signup",
        "staff",
        "superuser",
        "support",
        "system",
        "team",
        "undefined",
        "user",
        "users",
        "webmaster",
        "weather",
        "www",
    }
)

UsernameState = Literal["first", "fix", "locked"]

LOCKED_MESSAGE = (
    "Your username can't be changed any more. Contact Barrels support if you need "
    "it changed."
)
FORMAT_MESSAGE = (
    "A username is 3 to 30 characters: lowercase letters, numbers, dots and "
    "underscores. It starts with a letter and has no two dots in a row."
)
UNAVAILABLE_MESSAGE = "That username isn't available. Choose another."


def normalise(raw: str) -> str:
    return raw.strip().lower()


def is_reserved(name: str) -> bool:
    return name in RESERVED or name.replace(".", "").replace("_", "") in RESERVED


def is_well_formed(name: str) -> bool:
    return bool(_FORMAT.fullmatch(name)) and ".." not in name


def check_rules(name: str) -> None:
    """Raise 422 unless ``name`` (already normalised) follows the format and is not
    reserved. Does not look at the database."""
    if placeholders.is_placeholder_username(name):
        raise AppException("That username can't be used. Choose another.", 422)
    if not is_well_formed(name):
        raise AppException(FORMAT_MESSAGE, 422)
    if is_reserved(name):
        raise AppException(UNAVAILABLE_MESSAGE, 422)


@dataclass(frozen=True)
class ChangeState:
    state: UsernameState
    #: End of the 14-day window while ``state`` is ``fix``; otherwise null.
    change_allowed_until: datetime | None


def change_state(user: User, *, now: datetime | None = None) -> ChangeState:
    now = now or utc_now()
    chosen_at = user.username_chosen_at
    if chosen_at is None:
        return ChangeState("first", None)
    until = chosen_at + timedelta(days=CHANGE_WINDOW_DAYS)
    if user.username_change_count == 0 and now <= until:
        return ChangeState("fix", until)
    return ChangeState("locked", None)


async def _taken_by_other(
    session: AsyncSession, names: set[str], *, user_id: uuid.UUID
) -> set[str]:
    rows = await session.scalars(
        select(func.lower(User.username)).where(
            func.lower(User.username).in_(names), User.id != user_id
        )
    )
    return set(rows)


async def _held_by_other(
    session: AsyncSession, names: set[str], *, user_id: uuid.UUID, now: datetime
) -> set[str]:
    rows = await session.scalars(
        select(HeldUsername.username_lower).where(
            HeldUsername.username_lower.in_(names),
            HeldUsername.held_until > now,
            HeldUsername.user_id != user_id,
        )
    )
    return set(rows)


async def unavailable_names(
    session: AsyncSession, names: set[str], *, user_id: uuid.UUID, now: datetime
) -> set[str]:
    """The subset of ``names`` (lower-case) another account uses or is holding."""
    if not names:
        return set()
    return await _taken_by_other(session, names, user_id=user_id) | (
        await _held_by_other(session, names, user_id=user_id, now=now)
    )


async def _require_available(
    session: AsyncSession, name: str, *, user_id: uuid.UUID, now: datetime
) -> None:
    if await unavailable_names(session, {name}, user_id=user_id, now=now):
        raise AppException(UNAVAILABLE_MESSAGE, 409)


async def _hold_old_name(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    old: str,
    new: str,
    now: datetime,
) -> None:
    """Hold ``old`` for 90 days (not when only the case changed) and release the
    person's own earlier hold on ``new``."""
    new_lower = new.lower()
    await session.execute(
        delete(HeldUsername).where(
            HeldUsername.user_id == user_id, HeldUsername.username_lower == new_lower
        )
    )
    old_lower = old.lower()
    if old_lower == new_lower or placeholders.is_placeholder_username(old):
        return
    await session.execute(
        delete(HeldUsername).where(HeldUsername.username_lower == old_lower)
    )
    session.add(
        HeldUsername(
            username_lower=old_lower,
            user_id=user_id,
            held_until=now + timedelta(days=HOLD_DAYS),
        )
    )


async def _audit(
    session: AsyncSession,
    *,
    actor_id: uuid.UUID,
    target_id: uuid.UUID,
    action: str,
    old: str,
    new: str,
    reason: str | None = None,
) -> None:
    audit.set_actor(session, actor_id)
    changes: dict[str, tuple[object, object]] = {"username": (old, new)}
    if reason is not None:
        changes["reason"] = (None, reason)
    await audit.record_change(
        session,
        entity_type="account",
        entity_id=str(target_id),
        record_type="username",
        record_id=str(target_id),
        action=action,
        changes=changes,
        sensitive=frozenset({"reason"}),
    )


async def _commit(session: AsyncSession, user: User) -> None:
    try:
        await session.commit()
    except IntegrityError as error:
        # Two people took the same name at the same moment: the unique index decides.
        await session.rollback()
        raise AppException(UNAVAILABLE_MESSAGE, 409) from error
    await session.refresh(user)


async def choose_own(*, session: AsyncSession, user: User, raw: str) -> User:
    """The person's own choice: the free first one, or the one fix inside 14 days."""
    name = normalise(raw)
    check_rules(name)
    now = utc_now()
    state = change_state(user, now=now)
    if state.state == "locked":
        raise AppException(LOCKED_MESSAGE, 403)
    user_id, old = user.id, user.username
    if name == old and state.state == "fix":
        return user
    if name != old:
        await _require_available(session, name, user_id=user_id, now=now)
        await _hold_old_name(session, user_id=user_id, old=old, new=name, now=now)
        user.username = name
    if state.state == "first":
        user.username_chosen_at = now
        action = "username_chosen"
    else:
        user.username_change_count += 1
        action = "username_changed"
    session.add(user)
    await _audit(
        session, actor_id=user_id, target_id=user_id, action=action, old=old, new=name
    )
    await _commit(session, user)
    return user


async def admin_change(
    *, session: AsyncSession, actor: User, user: User, raw: str, reason: str
) -> User:
    """Support's change: no window, always counted, audited with the reason."""
    name = normalise(raw)
    check_rules(name)
    if placeholders.is_placeholder_username(user.username):
        raise AppException("That account has been deleted.", 409)
    now = utc_now()
    old = user.username
    if name == old:
        raise AppException("That is already this person's username.", 409)
    user_id = user.id
    await _require_available(session, name, user_id=user_id, now=now)
    await _hold_old_name(session, user_id=user_id, old=old, new=name, now=now)
    user.username = name
    if user.username_chosen_at is None:
        user.username_chosen_at = now
    user.username_change_count += 1
    session.add(user)
    await _audit(
        session,
        actor_id=actor.id,
        target_id=user_id,
        action="username_admin",
        old=old,
        new=name,
        reason=reason,
    )
    await _commit(session, user)
    return user


def _slug(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", (value or "").lower())


def _candidates(user: User) -> list[str]:
    first, last = _slug(user.first_name), _slug(user.last_name)
    local = _slug(user.email.split("@", 1)[0])
    raw: list[str] = []
    if first and last:
        raw += [
            f"{first}.{last}",
            f"{first}{last}",
            f"{first}_{last}",
            f"{first[0]}{last}",
            f"{last}.{first}",
        ]
    raw += [base for base in (first, local) if base]
    for base in (f"{first}.{last}" if first and last else "", first or local):
        if base:
            raw += [f"{base}{number}" for number in (1, 7, 23, 99)]
    seen: list[str] = []
    for candidate in raw:
        name = candidate[:MAX_LENGTH]
        if name not in seen and is_well_formed(name) and not is_reserved(name):
            seen.append(name)
    return seen


async def suggestions(session: AsyncSession, user: User) -> list[str]:
    """Up to five valid names built from the person's name, free right now."""
    now = utc_now()
    candidates = _candidates(user)
    blocked = await unavailable_names(
        session, set(candidates), user_id=user.id, now=now
    )
    free = [name for name in candidates if name not in blocked]
    return free[:SUGGESTION_COUNT]
