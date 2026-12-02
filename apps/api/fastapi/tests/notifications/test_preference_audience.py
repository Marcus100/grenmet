"""#2362: preferences list only the notifications a person can receive.

Each event names who can receive it (``EventDef.receivers``, the rule its sender
uses); ``GET /notifications/preferences`` lists only those events and ``PUT``
refuses the others as unknown.
"""

import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import User
from src.exceptions import AppException
from src.notifications import events
from src.notifications import service as notification_service
from src.notifications.models import NotificationPreference
from src.notifications.schemas import NotificationPreferenceUpdate
from src.organisations.models import Membership, MembershipRole, MembershipStatus
from tests.factories import (
    assign_role,
    make_department,
    make_employee,
    make_role_with_permission,
    make_user,
)

PREFERENCES = "/api/v1/notifications/preferences"
TICKET_ISSUED = "events.ticket_issued"
LISTING_PUBLISHED = "events.listing_published"
ORGANISER_APPROVED = "events.organiser_approved"
WORKFLOW_APPROVED = "workflow.approved"
STORES_APPROVED = "stores.requisition_approved"
INCIDENT_OPENED = "incidents.opened"
GMS_WARNING = "gms.warning_changed"
NHC_PULL_FAILED = "nhc.pull_failed"


async def _listed(db: AsyncSession, user: User) -> set[str]:
    return {
        p.event_key
        for p in await notification_service.list_preferences(session=db, user=user)
    }


def _staff_keys(keys: set[str]) -> set[str]:
    prefixes = ("workflow.", "stores.", "gms.", "incidents.", "cases.", "nhc.")
    return {key for key in keys if key.startswith(prefixes)}


def test_every_registered_event_names_who_can_receive_it() -> None:
    catalogue = events.all_events()
    assert {TICKET_ISSUED, WORKFLOW_APPROVED, GMS_WARNING} <= {e.key for e in catalogue}
    for event in catalogue:
        assert event.receivers != events.Audience(), event.key


async def test_member_of_the_public_sees_only_public_notifications(
    db_async: AsyncSession,
) -> None:
    person = await make_user(db_async)

    listed = await _listed(db_async, person)

    assert {TICKET_ISSUED, LISTING_PUBLISHED} <= listed
    assert _staff_keys(listed) == set()
    assert ORGANISER_APPROVED not in listed
    assert all(events.get(key).receivers.everyone for key in listed)


async def test_employee_sees_hr_notifications_but_not_gms_ones(
    db_async: AsyncSession,
) -> None:
    person = await make_user(db_async)
    department = await make_department(db_async, "dept_pref_audience")
    await make_employee(db_async, user=person, department_id=department.id)

    listed = await _listed(db_async, person)

    assert {WORKFLOW_APPROVED, STORES_APPROVED, TICKET_ISSUED} <= listed
    assert GMS_WARNING not in listed
    assert INCIDENT_OPENED not in listed


async def test_gms_staff_see_gms_notifications(db_async: AsyncSession) -> None:
    person = await make_user(db_async)
    department = await make_department(db_async, "gms")
    await make_employee(db_async, user=person, department_id=department.id)

    listed = await _listed(db_async, person)

    assert {GMS_WARNING, NHC_PULL_FAILED, WORKFLOW_APPROVED} <= listed


async def test_a_role_carrying_a_sender_permission_is_enough(
    db_async: AsyncSession,
) -> None:
    person = await make_user(db_async)
    role, _ = await make_role_with_permission(db_async, "eregister.observe")
    await assign_role(db_async, user=person, role=role)

    listed = await _listed(db_async, person)

    assert GMS_WARNING in listed
    assert WORKFLOW_APPROVED not in listed


async def test_ended_employment_stops_staff_notifications(
    db_async: AsyncSession,
) -> None:
    from src.hr.models import EmploymentStatus

    person = await make_user(db_async)
    department = await make_department(db_async, "dept_pref_ended")
    record = await make_employee(db_async, user=person, department_id=department.id)
    record.status = EmploymentStatus.TERMINATED
    await db_async.commit()

    assert WORKFLOW_APPROVED not in await _listed(db_async, person)


async def test_organisation_member_sees_organisation_notifications(
    db_async: AsyncSession,
) -> None:
    person = await make_user(db_async)
    db_async.add(
        Membership(
            id=uuid.uuid4().hex,
            organisation_id="gaa",
            user_id=person.id,
            role=MembershipRole.MEMBER.value,
            status=MembershipStatus.ACTIVE.value,
        )
    )
    await db_async.commit()

    listed = await _listed(db_async, person)

    assert {INCIDENT_OPENED, ORGANISER_APPROVED} <= listed
    assert WORKFLOW_APPROVED not in listed


async def test_superuser_sees_every_notification(db_async: AsyncSession) -> None:
    admin = await make_user(db_async, superuser=True)

    assert await _listed(db_async, admin) == {e.key for e in events.all_events()}


async def test_saving_a_notification_outside_the_audience_is_refused(
    db_async: AsyncSession,
) -> None:
    person = await make_user(db_async)
    person_id = person.id

    with pytest.raises(AppException) as refused:
        await notification_service.update_preferences(
            session=db_async,
            user=person,
            payload=[
                NotificationPreferenceUpdate(
                    event_key=WORKFLOW_APPROVED, email_enabled=False
                )
            ],
        )
    assert refused.value.status_code == 400
    await db_async.rollback()
    stored = await db_async.scalar(
        select(NotificationPreference).where(
            NotificationPreference.user_id == person_id,
            NotificationPreference.event_key == WORKFLOW_APPROVED,
        )
    )
    assert stored is None
    await db_async.refresh(person)

    saved = await notification_service.update_preferences(
        session=db_async,
        user=person,
        payload=[
            NotificationPreferenceUpdate(
                event_key=LISTING_PUBLISHED, email_enabled=False
            )
        ],
    )
    listing = next(p for p in saved if p.event_key == LISTING_PUBLISHED)
    assert listing.email_enabled is False
    assert _staff_keys({p.event_key for p in saved}) == set()


@pytest.mark.usefixtures("db_async")
async def test_the_route_lists_only_receivable_notifications(
    async_client: httpx.AsyncClient,
    normal_user_token_headers_async: dict[str, str],
) -> None:
    listed = await async_client.get(
        PREFERENCES, headers=normal_user_token_headers_async
    )
    assert listed.status_code == 200, listed.text
    assert LISTING_PUBLISHED in {p["event_key"] for p in listed.json()}
