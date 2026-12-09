"""Products plug into organisation access and verification changes (#2873)."""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.events import organisation_hooks
from src.organisations import product_hooks, service
from src.organisations.models import MembershipRole
from src.ticketing import access_watch, app_role
from tests.factories import make_user
from tests.organisations.support import make_org


def test_ticketing_and_events_install_their_hooks() -> None:
    # src.database ran every manifest's registrations when the app was imported.
    assert product_hooks._access_watchers[app_role.APP_KEY] is access_watch.watch
    assert product_hooks.watches(app_role.APP_KEY)
    assert organisation_hooks.organiser_follows in product_hooks._verification_listeners


async def test_access_watchers_run_before_and_after_in_order(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[str] = []

    def watcher(name: str) -> product_hooks.AccessWatcher:
        async def watch(
            _session: AsyncSession, organisation_id: str
        ) -> product_hooks.AfterAccessChange:
            calls.append(f"before {name} {organisation_id}")

            async def after() -> None:
                calls.append(f"after {name}")

            return after

        return watch

    monkeypatch.setattr(
        product_hooks,
        "_access_watchers",
        {"one": watcher("one"), "two": watcher("two")},
    )

    pending = await product_hooks.before_access_change(db_async, "org-1")
    await product_hooks.after_access_change(pending)
    only_two = await product_hooks.before_access_change(
        db_async, "org-2", app_key="two"
    )
    await product_hooks.after_access_change(only_two)

    assert calls == [
        "before one org-1",
        "before two org-1",
        "after one",
        "after two",
        "before two org-2",
        "after two",
    ]
    assert not product_hooks.watches("three")


def test_a_verification_listener_is_added_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(product_hooks, "_verification_listeners", [])

    product_hooks.on_verification_decided(organisation_hooks.organiser_follows)
    product_hooks.on_verification_decided(organisation_hooks.organiser_follows)

    assert product_hooks._verification_listeners == [
        organisation_hooks.organiser_follows
    ]


async def test_decide_verification_tells_every_listener(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    decisions: list[product_hooks.VerificationDecided] = []

    async def listener(
        _session: AsyncSession, decision: product_hooks.VerificationDecided
    ) -> None:
        decisions.append(decision)

    monkeypatch.setattr(product_hooks, "_verification_listeners", [listener])
    admin = await make_user(db_async, superuser=True)
    owner = await make_user(db_async)
    org = await make_org(db_async, "Hook Co", members=((owner, MembershipRole.OWNER),))

    await service.decide_verification(
        db_async, admin, org.id, verified=True, reason="Papers checked"
    )
    await service.decide_verification(
        db_async, admin, org.id, verified=False, reason="Papers expired"
    )

    assert [(d.verified, d.rejected) for d in decisions] == [
        (True, False),
        (False, False),
    ]
    assert all(d.actor is admin and d.organisation.id == org.id for d in decisions)
