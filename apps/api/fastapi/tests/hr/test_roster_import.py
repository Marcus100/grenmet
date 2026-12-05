from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import Permission, Role, RoleAssignmentScope
from src.auth.schemas import UserCreate
from src.auth.service import create_user
from src.hr.models import Department
from src.hr.roster.models import ShiftCatalog, ShiftCategory
from src.hr.roster.schemas import RosterCsvValidationRequest
from src.hr.roster.service import validate_roster_csv
from tests.factories import assign_role
from tests.utils.utils import random_email, random_lower_string


async def test_roster_csv_validation_detects_invalid_shift(
    db_async: AsyncSession,
) -> None:
    user = await create_user(
        session=db_async,
        user_create=UserCreate(
            email=random_email(),
            username=f"csv_{random_lower_string()[:12]}",
            password="password123",
            first_name="CSV",
            last_name="User",
        ),
    )
    role = Role(name=f"ROSTER_ADMIN_{random_lower_string().upper()}")
    permission = Permission(
        key=f"roster.import.{random_lower_string()}",
        action="create",
        entity="roster_import",
        access="department",
        description="Import roster",
    )
    role.permissions.append(permission)
    compatible_permission = Permission(
        key="roster.import",
        action="create",
        entity="roster_import",
        access="department",
        description="Import roster canonical",
    )
    role.permissions.append(compatible_permission)
    await db_async.refresh(user, attribute_names=["roles"])
    user.roles.append(role)
    if not await db_async.get(Department, "dept_csv"):
        db_async.add(
            Department(
                organisation_id="gaa", code="dept_csv", id="dept_csv", name="Dept CSV"
            )
        )
    result = await db_async.execute(
        select(ShiftCatalog).where(ShiftCatalog.code == "M")
    )
    if not result.scalars().first():
        db_async.add(
            ShiftCatalog(
                code="M",
                label="Morning",
                category=ShiftCategory.WORK,
                start_time="06:00",
                end_time="14:00",
            )
        )
    db_async.add(role)
    db_async.add(permission)
    db_async.add(compatible_permission)
    db_async.add(user)
    await db_async.commit()

    await assign_role(
        db_async,
        user=user,
        role=role,
        scope=RoleAssignmentScope.DEPARTMENT,
        department_id="dept_csv",
    )

    response = await validate_roster_csv(
        session=db_async,
        current_user=user,
        payload=RosterCsvValidationRequest(
            department_id="dept_csv",
            csv_text=f"user_id,assignment_date,shift_code\n{user.id},2026-03-01,Z",
            file_name="bad.csv",
        ),
    )
    assert response.invalid_rows == 1
