"""The default role bundle every member of a Bookings organisation gets (#3424 B7).

Customer notes need ``bookings.notes.read`` and ``bookings.notes.write``, held by the
``bookings-member`` bundle. So that nobody loses access it is granted when a member
joins (invitation or direct add), when the organisation gets Bookings, and by a data
migration for members who already exist. An admin can still revoke it from one member,
and it is then not granted again.
"""

import os
import uuid
from collections.abc import Callable
from types import ModuleType

import httpx
import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from src.config import settings
from src.database import engine
from src.organisations import grants, service
from src.organisations.models import Membership, MembershipGrant, MembershipRole
from src.utils.datetime import utc_now
from tests.database_target import require_owned_database
from tests.factories import make_user
from tests.organisations.support import make_org
from tests.organisations.test_members import _accept, _invite, _token_for

BUNDLE = "bookings-member"
REVISION = "bookingsmembergrants20261211"


async def _live_grants(db: AsyncSession, org_id: str, user_id: uuid.UUID) -> list[str]:
    rows = await db.scalars(
        select(MembershipGrant.role_key)
        .join(Membership, Membership.id == MembershipGrant.membership_id)
        .where(
            Membership.organisation_id == org_id,
            Membership.user_id == user_id,
            MembershipGrant.revoked_at.is_(None),
        )
    )
    return list(rows)


async def _membership_of(
    db: AsyncSession, org_id: str, user_id: uuid.UUID
) -> Membership:
    return (
        await db.scalars(
            select(Membership).where(
                Membership.organisation_id == org_id, Membership.user_id == user_id
            )
        )
    ).one()


async def test_a_member_gets_the_bundle_when_bookings_is_switched_on(
    db_async: AsyncSession,
) -> None:
    owner, member = await make_user(db_async), await make_user(db_async)
    org = await make_org(
        db_async,
        "Switch On Co",
        members=((owner, MembershipRole.OWNER), (member, MembershipRole.MEMBER)),
        apps=("bookings",),
    )
    assert await _live_grants(db_async, org.id, member.id) == [BUNDLE]


async def test_an_organisation_without_bookings_grants_nothing_until_it_gets_it(
    db_async: AsyncSession,
) -> None:
    owner, member = await make_user(db_async), await make_user(db_async)
    org = await make_org(
        db_async,
        "No Bookings Co",
        members=((owner, MembershipRole.OWNER), (member, MembershipRole.MEMBER)),
    )
    assert await _live_grants(db_async, org.id, member.id) == []

    await service.set_app_enabled(
        db_async, organisation_id=org.id, app_key="bookings", enabled=True
    )
    await db_async.commit()

    assert await _live_grants(db_async, org.id, member.id) == [BUNDLE]


async def test_a_member_added_later_gets_the_bundle(db_async: AsyncSession) -> None:
    owner, later = await make_user(db_async), await make_user(db_async)
    org = await make_org(
        db_async, "Add Co", members=((owner, MembershipRole.OWNER),), apps=("bookings",)
    )
    await service.add_member(
        db_async, organisation_id=org.id, user_id=later.id, role=MembershipRole.MEMBER
    )
    await db_async.commit()
    assert await _live_grants(db_async, org.id, later.id) == [BUNDLE]


async def test_an_invited_member_gets_the_bundle_on_accepting(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner = await make_user(db_async)
    guest = await make_user(db_async, email="notes.guest@example.com")
    org = await make_org(
        db_async,
        "Invite Notes Co",
        members=((owner, MembershipRole.OWNER),),
        apps=("bookings",),
    )
    created = await _invite(async_client, owner, org, "notes.guest@example.com")
    assert created.status_code == 201
    token = await _token_for(db_async, "notes.guest@example.com")

    accepted = await _accept(async_client, guest, token)

    assert accepted.status_code == 200
    assert await _live_grants(db_async, org.id, guest.id) == [BUNDLE]


async def test_another_organisation_is_untouched(db_async: AsyncSession) -> None:
    owner_a, member_a = await make_user(db_async), await make_user(db_async)
    owner_b, member_b = await make_user(db_async), await make_user(db_async)
    await make_org(
        db_async,
        "Has Bookings",
        members=((owner_a, MembershipRole.OWNER), (member_a, MembershipRole.MEMBER)),
        apps=("bookings",),
    )
    other = await make_org(
        db_async,
        "Events Only",
        members=((owner_b, MembershipRole.OWNER), (member_b, MembershipRole.MEMBER)),
        apps=("events",),
    )
    assert await _live_grants(db_async, other.id, member_b.id) == []


async def test_a_repeat_grants_nothing_and_a_revoked_grant_stays_revoked(
    db_async: AsyncSession,
) -> None:
    owner, member = await make_user(db_async), await make_user(db_async)
    org = await make_org(
        db_async,
        "Repeat Co",
        members=((owner, MembershipRole.OWNER), (member, MembershipRole.MEMBER)),
        apps=("bookings",),
    )
    assert await grants.ensure_default_grants(db_async, organisation_id=org.id) == 0

    membership = await _membership_of(db_async, org.id, member.id)
    grant = (
        await db_async.scalars(
            select(MembershipGrant).where(
                MembershipGrant.membership_id == membership.id
            )
        )
    ).one()
    grant.revoked_at = utc_now()
    await db_async.commit()

    assert await grants.ensure_default_grants(db_async, organisation_id=org.id) == 0
    assert await _live_grants(db_async, org.id, member.id) == []


# --- the migration ---------------------------------------------------------------------


@pytest.fixture
def migration() -> ModuleType:
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    return target.module


def _run(connection: Connection, step: Callable[[], None]) -> None:
    connection.commit()
    context = MigrationContext.configure(connection)
    with Operations.context(context), context.begin_transaction():
        step()
    connection.commit()


def test_the_revision_follows_the_hr_setup_splits_head() -> None:
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    assert target.down_revision == "hrsetupsplits20261211"


async def test_the_migration_backfills_existing_members_and_its_downgrade_undoes_only_that(
    db_async: AsyncSession, migration: ModuleType
) -> None:
    owner, member, removed, revoked, plain_owner, plain_member = [
        await make_user(db_async) for _ in range(6)
    ]
    ids = {u: u.id for u in (owner, member, removed, revoked, plain_member)}
    org = await make_org(
        db_async,
        "Backfill Co",
        members=(
            (owner, MembershipRole.OWNER),
            (member, MembershipRole.MEMBER),
            (removed, MembershipRole.MEMBER),
            (revoked, MembershipRole.MEMBER),
        ),
        apps=("bookings",),
    )
    plain = await make_org(
        db_async,
        "Plain Co",
        members=(
            (plain_owner, MembershipRole.OWNER),
            (plain_member, MembershipRole.MEMBER),
        ),
    )
    org_id, plain_id = org.id, plain.id
    # The state before the deploy: nobody holds the bundle; one member was removed and
    # one had the bundle taken away by an admin.
    removed_membership = await _membership_of(db_async, org_id, ids[removed])
    removed_membership.status = "removed"
    await db_async.execute(text("DELETE FROM org.membership_grant"))
    revoked_membership = await _membership_of(db_async, org_id, ids[revoked])
    db_async.add(
        MembershipGrant(
            id="grant_revokedbefore",
            membership_id=revoked_membership.id,
            organisation_id=org_id,
            role_key=BUNDLE,
            granted_at=utc_now(),
            revoked_at=utc_now(),
        )
    )
    await db_async.commit()
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)

    with engine.connect() as raw:
        connection = raw.execution_options(isolation_level="AUTOCOMMIT")
        _run(connection, migration.upgrade)
        _run(connection, migration.upgrade)  # a rerun changes nothing

    assert await _live_grants(db_async, org_id, ids[owner]) == [BUNDLE]
    assert await _live_grants(db_async, org_id, ids[member]) == [BUNDLE]
    assert await _live_grants(db_async, org_id, ids[removed]) == []
    assert await _live_grants(db_async, org_id, ids[revoked]) == []
    assert await _live_grants(db_async, plain_id, ids[plain_member]) == []

    # A grant an admin made by hand has a granter and is left alone by the downgrade.
    by_hand = await _membership_of(db_async, org_id, ids[owner])
    db_async.add(
        MembershipGrant(
            id="grant_byhandbookings",
            membership_id=by_hand.id,
            organisation_id=org_id,
            role_key="bookings-bookings-cancel",
            granted_by=owner.id,
            granted_at=utc_now(),
        )
    )
    await db_async.commit()
    with engine.connect() as raw:
        _run(raw.execution_options(isolation_level="AUTOCOMMIT"), migration.downgrade)
    db_async.expire_all()

    assert await _live_grants(db_async, org_id, ids[member]) == []
    assert await _live_grants(db_async, org_id, ids[owner]) == [
        "bookings-bookings-cancel"
    ]
