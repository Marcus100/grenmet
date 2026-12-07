import uuid

from sqlalchemy import delete, false, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.sql.elements import ColumnElement

from src.auth import assignments as auth_assignments
from src.auth import service as auth_service
from src.auth.exceptions import LastSuperuserError
from src.auth.models import Permission, Role, User, UserImage, UserRoleAssignment
from src.auth.models import Session as LoginSession
from src.auth.permissions import ORGANISATION_BOUND_KEYS
from src.baseline.models import ApprovalPolicy, BaselineAudit, StaffCredential
from src.baseline.schemas import (
    BalanceInput,
    GradeInput,
    PolicyInput,
    RoleConfiguration,
    RolePermissionsInput,
    StaffCard,
    StaffInput,
    StaffSetup,
)
from src.exceptions import AppException
from src.hr import employment_status as hr_employment_status
from src.hr.leave import ledger
from src.hr.leave.models import UNTRACKED_LEAVE_TYPES
from src.hr.organisations import (
    department_for,
    validate_service_facts,
    validate_supervisor,
)
from src.staff.models import (
    Department,
    EmploymentRecord,
    EmploymentStatus,
    Grade,
    Organisation,
)
from src.utils.datetime import utc_now


def employment_complete(employment: EmploymentRecord | None) -> bool:
    return bool(
        employment
        and employment.status == EmploymentStatus.ACTIVE
        and employment.employee_number
        and employment.employment_type
        and employment.start_date
    )


def require_admin(user: User) -> None:
    if not user.is_superuser:
        raise AppException("Administrator access required", 403)


HR_SETUP_KEY = "hr.setup.manage"


async def setup_organisation_ids(session: AsyncSession, actor: User) -> set[str]:
    """Organisations where ``actor`` holds ``hr.setup.manage`` through a live assignment."""
    from src.auth.access import effective_roles
    from src.auth.policy import _active_assignments

    held = {
        role.id
        for role in await effective_roles(session, actor)
        if any(permission.key == HR_SETUP_KEY for permission in role.permissions)
    }
    if not held:
        return set()
    return {
        grant.organisation_id
        for grant in await _active_assignments(session=session, user_id=actor.id)
        if grant.role_id in held
    }


async def require_setup_organisation(
    session: AsyncSession, actor: User, *organisation_ids: str | None
) -> None:
    """Refuse HR setup unless ``actor`` may act in every organisation it touches.

    Superusers keep every organisation. Anyone else needs a live assignment in each
    one (issue #1080). An action that names no organisation, such as the unassigned
    accounts list, is superuser only. Another organisation gets the same 404 as an
    unknown one, so existence does not leak.
    """
    if actor.is_superuser:
        return
    touched = [item for item in organisation_ids if item is not None]
    allowed = await setup_organisation_ids(session, actor)
    if not touched or not allowed:
        # No organisation to administer at all: plain refusal, no organisation hint.
        raise AppException("Administrator access required", 403)
    if any(item not in allowed for item in touched):
        raise AppException("Organisation not found", 404)


async def _staff_organisation_id(
    session: AsyncSession, user_id: uuid.UUID
) -> str | None:
    """The organisation a staff member belongs to: employment first, then credential."""
    employment = await employment_for(session, user_id)
    if employment is not None:
        return employment.organisation_id
    credential = await session.get(StaffCredential, user_id)
    if credential is None:
        return None
    department = await session.get(Department, credential.department_id)
    return department.organisation_id if department else None


async def _policy_organisation_id(session: AsyncSession, key: str) -> str | None:
    """Approval policies keyed ``hr:<department>:<kind>`` belong to that department's organisation."""
    if not key.startswith("hr:"):
        return None
    department = await session.get(Department, key.split(":")[1])
    return department.organisation_id if department else None


async def employment_for(
    session: AsyncSession, user_id: uuid.UUID
) -> EmploymentRecord | None:
    return (
        (
            await session.execute(
                select(EmploymentRecord).where(EmploymentRecord.user_id == user_id)
            )
        )
        .scalars()
        .first()
    )


async def card_for(session: AsyncSession, user: User) -> StaffCard:
    credential = await session.get(StaffCredential, user.id)
    if credential is None:
        raise AppException("No staff credential has been issued", 404)
    employment = await employment_for(session, user.id)
    department = await session.get(
        Department, employment.department_id if employment else credential.department_id
    )
    grade = await session.get(
        Grade,
        employment.grade_id
        if employment and employment.grade_id
        else credential.grade_id,
    )
    photo = (
        (await session.execute(select(UserImage).where(UserImage.user_id == user.id)))
        .scalars()
        .first()
    )
    photo_url = None
    if photo:
        if photo.object_key.startswith("/"):
            photo_url = photo.object_key
        else:
            from src.storage.service import StorageNotConfiguredError, storage_service

            try:
                photo_url = storage_service.presigned_download_url(photo.object_key)
            except StorageNotConfiguredError:
                photo_url = None
    status = "pending"
    if credential.revoked_at or (
        employment and employment.status != EmploymentStatus.ACTIVE
    ):
        status = "inactive"
    elif (
        user.is_active
        and auth_service.is_staff_eligible(user)
        and not user.registration_pending
        and employment
        and employment.status == EmploymentStatus.ACTIVE
        and department
        and grade
    ):
        status = "active"
    return StaffCard(
        email_verified=user.email_verified_at is not None,
        account_approved=not user.registration_pending,
        employment_ready=employment_complete(employment),
        issued_at=credential.created_at,
        user_id=user.id,
        number=credential.number,
        name=" ".join(
            filter(None, [user.first_name, user.middle_name, user.last_name])
        ),
        department=department.name if department else "",
        grade=grade.label if grade else "",
        photo=photo_url,
        status=status,
    )


async def list_staff(
    session: AsyncSession,
    organisation_id: str | None = None,
    *,
    unassigned: bool = False,
) -> list[StaffSetup]:
    if unassigned and organisation_id is not None:
        raise AppException(
            "Unassigned accounts do not have an organisation context", 400
        )
    if (
        organisation_id is not None
        and await session.get(Organisation, organisation_id) is None
    ):
        raise AppException("Organisation not found", 404)
    ownership = select(EmploymentRecord.user_id).where(
        EmploymentRecord.organisation_id == organisation_id
    )
    credential_ownership = (
        select(StaffCredential.user_id)
        .join(Department, Department.id == StaffCredential.department_id)
        .where(Department.organisation_id == organisation_id)
    )
    filters: list[ColumnElement[bool]] = []
    if unassigned:
        filters.append(~User.id.in_(select(EmploymentRecord.user_id)))
        filters.append(~User.id.in_(select(StaffCredential.user_id)))
    elif organisation_id is not None:
        filters.append(
            or_(
                User.id.in_(ownership),
                ~User.id.in_(select(EmploymentRecord.user_id))
                & User.id.in_(credential_ownership),
            )
        )
    rows = (
        await session.execute(
            select(StaffCredential, User)
            .select_from(User)
            .outerjoin(StaffCredential, StaffCredential.user_id == User.id)
            .where(
                *filters,
                User.username != "admin",
                # Public accounts appear only once they ask for staff access.
                or_(
                    User.registration_pending.is_(False),
                    User.staff_access_requested_at.is_not(None),
                ),
            )
        )
    ).all()
    result = []
    for credential, user in rows:
        employment = await employment_for(session, user.id)
        department = (
            await department_for(session, credential.department_id)
            if credential and not employment
            else None
        )
        result.append(
            StaffSetup(
                organisation_id=employment.organisation_id
                if employment
                else department.organisation_id
                if department
                else None,
                registration_pending=user.registration_pending,
                user_id=user.id,
                email=user.email,
                name=user.full_name,
                number=credential.number if credential else "",
                department_id=employment.department_id
                if employment
                else credential.department_id
                if credential
                else "",
                grade_id=employment.grade_id
                if employment and employment.grade_id
                else credential.grade_id
                if credential
                else "",
                mailbox_ready=credential.mailbox_ready if credential else False,
                account_active=user.is_active,
                staff_approval_ready=identity_ready_for_approval(user),
                email_verified=user.email_verified_at is not None,
                employment_ready=employment_complete(employment),
                employee_number=employment.employee_number if employment else None,
                employment_type=employment.employment_type if employment else None,
                start_date=employment.start_date if employment else None,
                continuous_service_date=employment.continuous_service_date
                if employment
                else None,
                probation_end_date=employment.probation_end_date
                if employment
                else None,
                probation_completed_date=employment.probation_completed_date
                if employment
                else None,
                service_details_source=employment.service_details_source
                if employment
                else None,
                supervisor_id=employment.supervisor_id if employment else None,
                status="inactive"
                if credential and credential.revoked_at
                else "ready"
                if employment_complete(employment)
                else "draft",
            )
        )
    return result


async def save_staff(
    session: AsyncSession, actor: User, user_id: uuid.UUID, body: StaffInput
) -> None:
    user = (
        (
            await session.execute(
                select(User).where(User.id == user_id).with_for_update()
            )
        )
        .scalars()
        .first()
    )
    if not user:
        raise AppException("User not found", 404)
    grade = await session.get(Grade, body.grade_id)
    if not grade or not grade.is_active or grade.department_id != body.department_id:
        raise AppException("Choose an active grade in this department", 400)
    department = await department_for(session, body.department_id)
    staff_organisation_id = await _staff_organisation_id(session, user_id)
    if not actor.is_superuser and (staff_organisation_id is None or user.is_superuser):
        # An account with no organisation yet is only listed to platform
        # administrators (the unassigned list is superuser only), so claiming it
        # for an organisation stays theirs too; so does any superuser account.
        raise AppException("Administrator access required", 403)
    await require_setup_organisation(
        session, actor, department.organisation_id, staff_organisation_id
    )
    if (
        body.organisation_id is not None
        and department.organisation_id != body.organisation_id
    ):
        raise AppException("Department is outside the selected organisation", 400)
    credential = await session.get(StaffCredential, user_id)
    if credential and credential.revoked_at:
        raise AppException(
            "Offboarded credentials cannot be reactivated through onboarding", 409
        )
    if not credential:
        credential = StaffCredential(
            user_id=user_id, department_id=body.department_id, grade_id=body.grade_id
        )
    credential.department_id, credential.grade_id = body.department_id, body.grade_id
    if body.mailbox_ready is not None:
        credential.mailbox_ready = body.mailbox_ready
    session.add(credential)
    employment = await employment_for(session, user_id)
    department = await department_for(session, body.department_id)
    if employment and employment.organisation_id != department.organisation_id:
        raise AppException(
            "Cross-organisation employment transfers are not supported", 400
        )
    if employment is None:
        employment = EmploymentRecord(
            user_id=user_id,
            department_id=body.department_id,
            organisation_id=department.organisation_id,
        )
    if body.supervisor_id:
        supervisor = await employment_for(session, body.supervisor_id)
        if (
            body.supervisor_id == user_id
            or not supervisor
            or supervisor.department_id != body.department_id
            or supervisor.status != EmploymentStatus.ACTIVE
        ):
            raise AppException(
                "Supervisor must be another active employee in the department", 400
            )
    await validate_supervisor(
        session, body.supervisor_id, department.organisation_id, user_id
    )
    personnel_updates = body.model_dump(exclude_unset=True)
    # Existing onboarding blanks preserve verified commencement and identity fields.
    personnel_updates = {
        key: value
        for key, value in personnel_updates.items()
        if value is not None
        or key
        in {
            "continuous_service_date",
            "probation_end_date",
            "probation_completed_date",
            "service_details_source",
        }
    }
    await validate_service_facts(personnel_updates, employment)
    # A department move re-assigns everything: the person's live roles in the
    # organisation end (the baseline SELF-scope staff role stays) and an
    # administrator re-grants at the destination. Same rule as the HR route
    # (#797); only a superuser reaches here, so organisation-wide roles end too (#1055).
    moved_department = (
        employment.department_id is not None
        and employment.department_id != body.department_id
    )
    if moved_department:
        await auth_assignments.end_assignments_for_employment(
            session=session,
            user_id=user_id,
            organisation_id=employment.organisation_id,
            organisation_wide=True,
        )
    employment.department_id = body.department_id
    employment.grade_id = body.grade_id
    employment.position = grade.label
    employment.supervisor_id = body.supervisor_id
    employment.updated_at = utc_now()
    # Save verified fields independently; workflow readiness still requires all three.
    for field in ("employee_number", "employment_type", "start_date"):
        value = getattr(body, field)
        if value is not None:
            setattr(employment, field, value)
    for field in (
        "continuous_service_date",
        "probation_end_date",
        "probation_completed_date",
        "service_details_source",
    ):
        if field in body.model_fields_set:
            setattr(employment, field, getattr(body, field))
    session.add(employment)
    session.add(
        BaselineAudit(
            actor_id=actor.id,
            subject_id=user_id,
            action="staff.setup",
            details=body.model_dump(mode="json"),
        )
    )
    await session.commit()


async def save_grade(
    session: AsyncSession, actor: User, grade_id: str, body: GradeInput
) -> Grade:
    department = await session.get(Department, body.department_id)
    if department is None:
        raise AppException("Department not found", 404)
    await require_setup_organisation(session, actor, department.organisation_id)
    grade = await session.get(Grade, grade_id)
    if grade and grade.department_id != body.department_id:
        raise AppException("A grade cannot be moved between departments", 400)
    duplicate = await session.scalar(
        select(Grade.id).where(
            Grade.department_id == body.department_id,
            Grade.code == body.code,
            Grade.id != grade_id,
        )
    )
    if duplicate is not None:
        raise AppException("Grade code already exists in this department", 409)
    if grade is None:
        grade = Grade(id=grade_id, **body.model_dump())
    else:
        for key, value in body.model_dump().items():
            setattr(grade, key, value)
        grade.updated_at = utc_now()
    session.add(grade)
    session.add(
        BaselineAudit(
            actor_id=actor.id,
            action="grade.update",
            details={"id": grade_id, **body.model_dump()},
        )
    )
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise AppException(
            "Grade conflicts with the current department configuration", 409
        ) from exc
    await session.refresh(grade)
    return grade


async def set_balance(
    session: AsyncSession, actor: User, user_id: uuid.UUID, body: BalanceInput
) -> None:
    await require_setup_organisation(
        session, actor, await _staff_organisation_id(session, user_id)
    )
    user = (
        (
            await session.execute(
                select(User).where(User.id == user_id).with_for_update()
            )
        )
        .scalars()
        .first()
    )
    if not user or not await employment_for(session, user_id):
        raise AppException("Complete employment setup first", 400)
    await ledger.set_to(
        session,
        user_id=user_id,
        leave_type=body.leave_type.value,
        target=body.balance,
        reason=body.reason,
        actor_id=actor.id,
    )
    session.add(
        BaselineAudit(
            actor_id=actor.id,
            subject_id=user_id,
            action="leave.balance",
            details=body.model_dump(mode="json"),
        )
    )
    await session.commit()


# Shown on the HR route instead of the auth route's last-superuser text (#1491): an HR
# manager must not learn that the target is the only superuser.
STAFF_OFFBOARD_CONFLICT = "Offboarding conflicts with the current account state. Ask an administrator to review it."


async def offboard(
    session: AsyncSession, actor: User, user_id: uuid.UUID, *, token: str
) -> None:
    if actor.id == user_id:
        raise AppException("Another administrator must offboard you", 400)
    user = await session.get(User, user_id)
    credential = await session.get(StaffCredential, user_id)
    if not user or not credential:
        raise AppException("Staff credential not found", 404)
    await require_setup_organisation(
        session, actor, await _staff_organisation_id(session, user_id)
    )
    from src.auth import superuser_invitation

    if user.is_superuser:
        # Deactivating a superuser needs what PATCH /auth/users/{id} needs: a superuser
        # with an authenticator whose session passed two-step sign-in (#1491). Anyone
        # else gets the same generic 403.
        await superuser_invitation.require_superuser_session(
            session, actor, token=token
        )
    try:
        # The last active superuser cannot be offboarded (#1481).
        await superuser_invitation.guard_last_superuser(session, target=user)
    except LastSuperuserError as exc:
        raise AppException(STAFF_OFFBOARD_CONFLICT, 409) from exc
    user.is_active = False
    # Offboarding: the invitations this account sent stop working (ADR-0059).
    await superuser_invitation.close_for_inviter(session, user_id)
    credential.revoked_at = utc_now()
    employment = await employment_for(session, user_id)
    if employment:
        # Ends the person's roles in that organisation with audit entries, the
        # same as the HR route and the daily job (#797). The rows are deleted below.
        await hr_employment_status.set_employment_status(
            session=session,
            employment=employment,
            status=EmploymentStatus.TERMINATED,
            organisation_wide=True,
        )
    await session.execute(delete(LoginSession).where(LoginSession.user_id == user_id))
    await session.execute(
        delete(UserRoleAssignment).where(UserRoleAssignment.user_id == user_id)
    )
    from src.orm import Base

    link = Base.metadata.tables["user_role"]
    await session.execute(delete(link).where(link.c.user_id == user_id))
    session.add(user)
    session.add(credential)
    session.add(
        BaselineAudit(
            actor_id=actor.id,
            subject_id=user_id,
            action="staff.offboard",
            details={"external_accounts_require_verification": ["SURFACE", "wis2box"]},
        )
    )
    await session.commit()


async def require_ready(
    session: AsyncSession,
    user_id: uuid.UUID,
    department_id: str,
    *,
    own_prior_department: bool = False,
) -> None:
    """Refuse unless the employee is set up and active in ``department_id``.

    ``own_prior_department`` is only for an employee acting on their own record of
    attendance rostered under a department they were transferred out of: the
    department may then differ from the employment one if both belong to the same
    organisation, and the grade check follows the current employment department.
    Callers only: with this flag ``department_id`` MUST come from a roster-backed
    attendance record or its workflow, never from client input.
    """
    credential = await session.get(StaffCredential, user_id)
    if credential is None:
        raise AppException("Complete staff onboarding before using HR workflows", 409)
    employment = await employment_for(session, user_id)
    expected_department = department_id
    if (
        own_prior_department
        and employment is not None
        and employment.department_id != department_id
    ):
        prior = await session.get(Department, department_id)
        if prior is not None and prior.organisation_id == employment.organisation_id:
            expected_department = employment.department_id
    grade = (
        await session.get(Grade, employment.grade_id)
        if employment and employment.grade_id
        else None
    )
    if (
        grade is None
        or not grade.is_active
        or grade.department_id != expected_department
        or credential.revoked_at
        or not employment
        or not employment_complete(employment)
        or employment.status != EmploymentStatus.ACTIVE
        or employment.department_id != expected_department
    ):
        raise AppException(
            "Complete active employment setup in this department before using HR workflows",
            409,
        )


async def require_leave_ready(
    session: AsyncSession, user_id: uuid.UUID, department_id: str, leave_type: str
) -> None:
    await require_ready(session, user_id, department_id)
    if leave_type in {item.value for item in UNTRACKED_LEAVE_TYPES}:
        return
    if await session.get(StaffCredential, user_id) and not await ledger.has_entry(
        session, user_id, leave_type
    ):
        raise AppException(
            "Verify the opening balance for this leave type before submission", 409
        )


async def read_setup_grades(
    *, session: AsyncSession, current_user: User, organisation_id: str | None = None
) -> list[Grade]:
    await require_setup_organisation(session, current_user, organisation_id)
    statement = select(Grade).order_by(Grade.rank)
    if organisation_id is not None:
        if await session.get(Organisation, organisation_id) is None:
            raise AppException("Organisation not found", 404)
        statement = statement.join(
            Department, Department.id == Grade.department_id
        ).where(Department.organisation_id == organisation_id)
    return list((await session.execute(statement)).scalars().all())


async def read_setup_departments(
    *, session: AsyncSession, current_user: User, organisation_id: str | None = None
) -> list[Department]:
    """Department names for HR setup admins, without the roster.view filter.

    Needs ``hr.setup.manage`` for every organisation named, like the grades read.
    """
    await require_setup_organisation(session, current_user, organisation_id)
    statement = select(Department).order_by(Department.name)
    if organisation_id is not None:
        if await session.get(Organisation, organisation_id) is None:
            raise AppException("Organisation not found", 404)
        statement = statement.where(Department.organisation_id == organisation_id)
    return list((await session.execute(statement)).scalars().all())


async def read_setup_policies(
    *, session: AsyncSession, current_user: User, organisation_id: str | None = None
) -> list[ApprovalPolicy]:
    await require_setup_organisation(session, current_user, organisation_id)
    statement = select(ApprovalPolicy)
    if organisation_id is not None:
        if await session.get(Organisation, organisation_id) is None:
            raise AppException("Organisation not found", 404)
        departments = list(
            (
                await session.execute(
                    select(Department.id).where(
                        Department.organisation_id == organisation_id
                    )
                )
            )
            .scalars()
            .all()
        )
        statement = (
            statement.where(
                or_(
                    *(
                        ApprovalPolicy.key.startswith(
                            f"hr:{department_id}:", autoescape=True
                        )
                        for department_id in departments
                    )
                )
            )
            if departments
            else statement.where(false())
        )
    return list((await session.execute(statement)).scalars().all())


async def update_setup_policy(
    *, session: AsyncSession, current_user: User, key: str, body: PolicyInput
) -> ApprovalPolicy:
    from src.exceptions import AppException

    await require_setup_organisation(
        session, current_user, await _policy_organisation_id(session, key)
    )
    policy = await session.get(ApprovalPolicy, key)
    if policy is None:
        raise AppException("Policy not found", 404)
    for field, value in body.model_dump().items():
        setattr(policy, field, value)
    session.add(policy)
    session.add(
        BaselineAudit(
            actor_id=current_user.id,
            action="approval.policy",
            details={"key": key, **body.model_dump()},
        )
    )
    await session.commit()
    await session.refresh(policy)
    return policy


async def read_role_configuration(
    *, session: AsyncSession, current_user: User
) -> list[RoleConfiguration]:
    require_admin(current_user)
    roles = (
        (await session.execute(select(Role).options(selectinload(Role.permissions))))
        .scalars()
        .all()
    )
    return [
        RoleConfiguration(
            id=role.id,
            name=role.name,
            permission_keys=[p.key for p in role.permissions if p.key],
        )
        for role in roles
    ]


async def update_role_configuration(
    *,
    session: AsyncSession,
    current_user: User,
    role_id: uuid.UUID,
    body: RolePermissionsInput,
) -> RoleConfiguration:
    from src.exceptions import AppException

    role = (
        (
            await session.execute(
                select(Role)
                .where(Role.id == role_id)
                .options(selectinload(Role.permissions))
                .with_for_update()
            )
        )
        .scalars()
        .first()
    )
    if not role:
        raise AppException("Role not found", 404)
    held = {p.key for p in role.permissions}
    if (set(body.permission_keys) - held) & ORGANISATION_BOUND_KEYS:
        raise AppException("Organisation permissions cannot be granted to a role", 400)
    permissions = (await session.execute(select(Permission))).scalars().all()
    selected = [p for p in permissions if p.key in body.permission_keys]
    if {p.key for p in selected} != set(body.permission_keys):
        raise AppException("Unknown permission key", 400)
    role.permissions = selected
    session.add(role)
    session.add(
        BaselineAudit(
            actor_id=current_user.id,
            action="role.permissions",
            details={"role_id": str(role_id), **body.model_dump()},
        )
    )
    await session.commit()
    return RoleConfiguration(
        id=role.id, name=role.name, permission_keys=body.permission_keys
    )


def identity_ready_for_approval(user: User) -> bool:
    """Any active account can be approved; email verification is shown, not required."""
    return user.is_active


async def approve_registration(
    session: AsyncSession, actor: User, user_id: uuid.UUID
) -> None:
    from src.auth.models import RoleAssignmentScope, UserRoleLink

    user = (
        (
            await session.execute(
                select(User).where(User.id == user_id).with_for_update()
            )
        )
        .scalars()
        .first()
    )
    if user is None:
        raise AppException("User not found", 404)
    await require_setup_organisation(
        session, actor, await _staff_organisation_id(session, user_id)
    )
    if not user.registration_pending:
        raise AppException("This registration has already been resolved", 409)
    employment = await employment_for(session, user_id)
    credential = await session.get(StaffCredential, user_id)
    if not identity_ready_for_approval(user):
        raise AppException(
            "The account must be active before approval",
            409,
        )
    grade = (
        await session.get(Grade, employment.grade_id)
        if employment and employment.grade_id
        else None
    )
    if (
        grade is None
        or not grade.is_active
        or not employment
        or grade.department_id != employment.department_id
        or employment.status != EmploymentStatus.ACTIVE
        or not credential
        or credential.revoked_at
    ):
        raise AppException(
            "Save an active department and grade in staff setup before approval", 409
        )
    role = (
        (await session.execute(select(Role).where(Role.name == "staff")))
        .scalars()
        .first()
    )
    if role is None:
        raise AppException(
            "Configure the staff role before approving registrations", 409
        )
    if await session.get(UserRoleLink, (user_id, role.id)) is None:
        session.add(UserRoleLink(user_id=user_id, role_id=role.id))
    assignment = (
        (
            await session.execute(
                select(UserRoleAssignment).where(
                    UserRoleAssignment.user_id == user_id,
                    UserRoleAssignment.role_id == role.id,
                    UserRoleAssignment.organisation_id == employment.organisation_id,
                    UserRoleAssignment.scope == RoleAssignmentScope.SELF,
                )
            )
        )
        .scalars()
        .first()
    )
    if assignment is None:
        assignment = UserRoleAssignment(
            user_id=user_id,
            role_id=role.id,
            scope=RoleAssignmentScope.SELF,
            organisation_id=employment.organisation_id,
        )
        session.add(assignment)
        grant_action = "CREATE"
    else:
        grant_action = "UPDATE"
    # Explicit approval is independent of expired/revoked departmental grants.
    assignment.authority_assignment_id = None
    assignment.effective_from = utc_now()
    assignment.effective_to = None
    from src.audit import service as audit_service

    audit_service.set_actor(session, actor.id)
    await auth_service.audit_assignment(session, assignment, grant_action)
    user.registration_pending = False
    session.add(user)
    session.add(
        BaselineAudit(
            actor_id=actor.id,
            subject_id=user_id,
            action="registration.approved",
            details={
                "department_id": employment.department_id,
                "grade_id": employment.grade_id,
            },
        )
    )
    await session.commit()
