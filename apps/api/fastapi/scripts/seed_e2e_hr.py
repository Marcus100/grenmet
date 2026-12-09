"""Seed the two accounts of the HR request journey (#3072, ADR-0081 step 5).

Idempotently creates, in a local database only:
- the GAA organisation and an "E2E HR" department (reused when they exist),
- a requester: staff role, complete employment, one grade, opening leave balances,
- an approver: the hr-supervisor role (organisation-wide), no employment needed,
- a one-step Leave approval template (the approver's role) for the department.

The journey itself (apps/web/gaa-admin/e2e/hr-request.signed-in.spec.ts) saves the
requester's signature, submits, approves and checks through the app. The accounts
carry placeholder credentials that exist only in a throwaway database.

Run from apps/api/fastapi (scripts/verification/e2e-api.sh prepare does):
    uv run --frozen --package fast-back python scripts/seed_e2e_hr.py
"""

import logging
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from src.auth.models import Role, RoleAssignmentScope, User, UserRoleAssignment
from src.auth.permissions import seed_permissions_and_roles
from src.auth.schemas import UserCreate
from src.auth.service import create_user_sync
from src.baseline.models import ApprovalPolicy
from src.config import settings
from src.database import engine
from src.hr.leave.models import LeaveBalanceEvent, LeaveEntryKind, LeaveType
from src.hr.models import EmploymentRecord, EmploymentType
from src.hr.workflow.models import (
    WorkflowStepTemplate,
    WorkflowTemplate,
    WorkflowType,
)
from src.staff.models import Department, Grade, Organisation, StaffCredential

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger("seed_e2e_hr")

LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}
ORGANISATION_ID = "gaa"
DEPARTMENT_ID = "e2e-hr"
GRADE_ID = "e2e-hr-officer"
# Placeholder password for a throwaway local database; the spec reads the same one.
PASSWORD = "e2e-hr-pass-123"
REQUESTER_EMAIL = "e2e.requester@example.com"
APPROVER_EMAIL = "e2e.approver@example.com"


def _user(session: Session, email: str, username: str, first: str, last: str) -> User:
    existing = session.scalars(select(User).where(User.email == email)).first()
    if existing:
        return existing
    return create_user_sync(
        session=session,
        user_create=UserCreate(
            email=email,
            username=username,
            password=PASSWORD,
            first_name=first,
            last_name=last,
        ),
    )


def _assign(session: Session, user: User, role_name: str, scope: RoleAssignmentScope):
    role = session.scalars(select(Role).where(Role.name == role_name)).one()
    if role.id not in {assigned.id for assigned in user.roles}:
        user.roles.append(role)
        session.add(user)
    held = session.scalars(
        select(UserRoleAssignment).where(
            UserRoleAssignment.user_id == user.id,
            UserRoleAssignment.role_id == role.id,
            UserRoleAssignment.organisation_id == ORGANISATION_ID,
        )
    ).first()
    if held is None:
        session.add(
            UserRoleAssignment(
                organisation_id=ORGANISATION_ID,
                user_id=user.id,
                role_id=role.id,
                scope=scope,
                department_id=None,
            )
        )
    return role


def _requester_records(session: Session, user: User) -> None:
    """Complete employment and opening balances, as the staff baseline leaves them."""
    employment = session.scalars(
        select(EmploymentRecord).where(EmploymentRecord.user_id == user.id)
    ).first()
    if employment is None:
        employment = EmploymentRecord(
            organisation_id=ORGANISATION_ID,
            user_id=user.id,
            department_id=DEPARTMENT_ID,
        )
    employment.grade_id = GRADE_ID
    employment.employee_number = "E2E-HR-0001"
    employment.employment_type = EmploymentType.FULL_TIME
    employment.start_date = date(2020, 1, 1)
    employment.position = "Officer"
    session.add(employment)
    if session.get(StaffCredential, user.id) is None:
        session.add(
            StaffCredential(
                user_id=user.id, department_id=DEPARTMENT_ID, grade_id=GRADE_ID
            )
        )
    for kind in (LeaveType.VACATION, LeaveType.SICK):
        held = session.scalars(
            select(LeaveBalanceEvent).where(
                LeaveBalanceEvent.user_id == user.id,
                LeaveBalanceEvent.leave_type == kind.value,
            )
        ).first()
        if held is None:
            session.add(
                LeaveBalanceEvent(
                    user_id=user.id,
                    leave_type=kind.value,
                    entry_kind=LeaveEntryKind.OPENING,
                    sequence=1,
                    delta_days=Decimal(30),
                    balance_after_days=Decimal(30),
                    reason="Opening balance for the end-to-end journey",
                    created_by_user_id=user.id,
                )
            )


def main() -> None:
    if settings.ENVIRONMENT != "local":
        raise SystemExit("seed_e2e_hr.py only runs against a local database")
    if settings.POSTGRES_SERVER not in LOCAL_HOSTS:
        raise SystemExit("seed_e2e_hr.py only runs against a database on this machine")
    with Session(engine) as session:
        seed_permissions_and_roles(session)
        if session.get(Organisation, ORGANISATION_ID) is None:
            session.add(Organisation(id=ORGANISATION_ID, code="gaa", name="GAA"))
            session.flush()
        if session.get(Department, DEPARTMENT_ID) is None:
            session.add(
                Department(
                    organisation_id=ORGANISATION_ID,
                    code="E2EHR",
                    id=DEPARTMENT_ID,
                    name="E2E HR",
                )
            )
            session.flush()
        if session.get(Grade, GRADE_ID) is None:
            session.add(
                Grade(
                    id=GRADE_ID,
                    department_id=DEPARTMENT_ID,
                    code="OFFICER",
                    label="Officer",
                    rank=1,
                )
            )
            session.flush()

        requester = _user(
            session, REQUESTER_EMAIL, "e2e_requester", "Rhea", "Requester"
        )
        approver = _user(session, APPROVER_EMAIL, "e2e_approver", "Abel", "Approver")
        _assign(session, requester, "staff", RoleAssignmentScope.SELF)
        approver_role = _assign(
            session, approver, "hr-supervisor", RoleAssignmentScope.ALL
        )
        _requester_records(session, requester)

        for kind in WorkflowType:
            key = f"hr:{DEPARTMENT_ID}:{kind.value}"
            if session.get(ApprovalPolicy, key) is None:
                session.add(ApprovalPolicy(key=key))

        has_template = session.scalars(
            select(WorkflowTemplate).where(
                WorkflowTemplate.department_id == DEPARTMENT_ID,
                WorkflowTemplate.workflow_type == WorkflowType.LEAVE_REQUEST,
            )
        ).first()
        if has_template is None:
            template = WorkflowTemplate(
                department_id=DEPARTMENT_ID,
                workflow_type=WorkflowType.LEAVE_REQUEST,
                name="Leave approval",
            )
            session.add(template)
            session.flush()
            session.add(
                WorkflowStepTemplate(
                    workflow_template_id=template.id,
                    step_order=1,
                    required_role_id=approver_role.id,
                    required_scope=RoleAssignmentScope.ALL,
                )
            )
        session.commit()
    logger.info("HR request journey accounts ready")


if __name__ == "__main__":
    main()
