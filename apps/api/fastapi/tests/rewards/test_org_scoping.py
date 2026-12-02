"""Organisation scoping of rewards id lookups (#2347).

Every route that takes a programme id from an organisation is answered only for
that organisation's own programme: another organisation's admin gets 404 and
the programme is unchanged. Review flags and adjustments carry no organisation;
they are platform records behind the platform permission ``rewards.manage``, so
an organisation owner without it gets 403 and the flag stays open.
"""

import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations.models import MembershipRole
from src.rewards import service
from src.rewards.config import rewards_settings
from src.rewards.exceptions import ProgramNotFoundError
from src.rewards.models import Entry, EntryKind, ProgramStatus, ReviewFlag
from src.rewards.schemas import ProgramCreate
from tests.factories import make_user
from tests.organisations.support import headers_for, make_org

API = "/api/v1/rewards"


async def _org_with_program(db: AsyncSession, name: str):
    owner = await make_user(db)
    org = await make_org(
        db,
        f"{name} {uuid.uuid4().hex[:6]}",
        members=((owner, MembershipRole.OWNER),),
        apps=("rewards",),
    )
    program = await service.create_program(
        db,
        organisation_id=org.id,
        actor=owner,
        payload=ProgramCreate(
            name=f"{name} card", stamps_required=2, reward_description="A treat"
        ),
    )
    await db.commit()
    return owner, org, program


@pytest.mark.asyncio
async def test_get_program_filters_by_organisation(db_async: AsyncSession) -> None:
    _owner_a, org_a, program_a = await _org_with_program(db_async, "Alpha")
    _owner_b, org_b, _program_b = await _org_with_program(db_async, "Beta")

    found = await service.get_program(db_async, program_a.id, organisation_id=org_a.id)
    assert found.id == program_a.id
    with pytest.raises(ProgramNotFoundError):
        await service.get_program(db_async, program_a.id, organisation_id=org_b.id)
    with pytest.raises(ProgramNotFoundError):
        await service.get_program(db_async, uuid.uuid4(), organisation_id=org_a.id)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "suffix", "body"),
    [
        ("patch", "/programs/{id}", {"status": "paused", "name": "Taken over"}),
        ("post", "/org/programs/{id}/pause", None),
        ("post", "/org/programs/{id}/resume", None),
    ],
)
async def test_other_organisation_cannot_change_a_programme(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    method: str,
    suffix: str,
    body: dict[str, str] | None,
) -> None:
    owner_a, org_a, program_a = await _org_with_program(db_async, "Alpha")
    owner_b, org_b, _program_b = await _org_with_program(db_async, "Beta")
    if suffix.endswith("/resume"):
        # Resume only changes something on a paused programme.
        await service.set_program_status(
            db_async, program_a, actor=owner_a, status=ProgramStatus.PAUSED
        )
        await db_async.commit()
    before = (program_a.status, program_a.name)
    url = API + suffix.format(id=program_a.id)

    resp = await async_client.request(
        method, url, headers=headers_for(owner_b, org_b.id), json=body
    )
    assert resp.status_code == 404, resp.text
    # Naming organisation A in the header does not help a non-member either.
    resp = await async_client.request(
        method, url, headers=headers_for(owner_b, org_a.id), json=body
    )
    assert resp.status_code in {403, 404}, resp.text

    await db_async.refresh(program_a)
    assert (program_a.status, program_a.name) == before
    # The owner of organisation A still can.
    own = await async_client.request(
        method, url, headers=headers_for(owner_a, org_a.id), json=body
    )
    assert own.status_code == 200, own.text


@pytest.mark.asyncio
async def test_organisation_owner_cannot_resolve_flags_or_adjust(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Flags and adjustments are platform records (``rewards.manage``), not
    organisation ones: owning an organisation with a programme grants nothing."""
    monkeypatch.setattr(rewards_settings, "VELOCITY_MAX_EARNS", 1)
    _owner_a, org_a, program_a = await _org_with_program(db_async, "Alpha")
    owner_b, org_b, _program_b = await _org_with_program(db_async, "Beta")
    customer = await make_user(db_async)
    for i in range(3):
        await service.earn_for_source(
            db_async,
            account_id=customer.id,
            organisation_id=org_a.id,
            source_type=service.EVENTS_ADMISSION,
            source_id=f"scope-{i}-{uuid.uuid4().hex[:6]}",
        )
    await db_async.commit()
    flag = await db_async.scalar(
        select(ReviewFlag).where(ReviewFlag.account_id == customer.id)
    )
    assert flag is not None

    for headers in (headers_for(owner_b), headers_for(owner_b, org_b.id)):
        resolve = await async_client.post(
            f"{API}/admin/flags/{flag.id}/resolve",
            headers=headers,
            json={"note": "Not mine to close"},
        )
        assert resolve.status_code == 403, resolve.text
        adjust = await async_client.post(
            f"{API}/admin/adjustments",
            headers=headers,
            json={
                "account_id": str(customer.id),
                "program_id": str(program_a.id),
                "amount": 5,
                "reason": "Cross-organisation attempt",
            },
        )
        assert adjust.status_code == 403, adjust.text

    await db_async.refresh(flag)
    assert flag.resolved_at is None
    adjusted = await db_async.scalar(
        select(Entry.id).where(
            Entry.account_id == customer.id, Entry.kind == EntryKind.ADJUST.value
        )
    )
    assert adjusted is None
