import uuid

from fastapi import APIRouter, status

from src.auth import step_up
from src.baseline import balance_import, catalogue, product_access, service
from src.baseline.dependencies import AdminUser, HrSetupUser
from src.baseline.models import ApprovalPolicy
from src.baseline.schemas import (
    BalanceImportRequest,
    BalanceImportResult,
    BalanceInput,
    CatalogueApply,
    CataloguePreview,
    DepartmentSetup,
    GradeInput,
    GradeSetup,
    PolicyInput,
    PolicyPublic,
    ProductAccessCurrent,
    ProductAccessInput,
    ProductAccessPublic,
    RoleConfiguration,
    RolePermissionsInput,
    StaffCard,
    StaffInput,
    StaffSetup,
)
from src.dependencies import ConsoleStepUp, CurrentUser, SessionDep, TokenDep
from src.models import ApiError, Message
from src.staff.models import Department, Grade

router = APIRouter(
    prefix="/hr",
    tags=["staff-setup"],
    responses={
        403: {
            "model": ApiError,
            "description": "HR setup access required (hr.setup.manage for the organisation; superuser for role bundles and product access)",
        },
        404: {
            "model": ApiError,
            "description": "Record not found, or outside the organisation you administer",
        },
        409: {"model": ApiError, "description": "Setup conflict"},
    },
)


@router.get(
    "/staff-card/me",
    response_model=StaffCard,
    summary="View your GAA staff credential",
    status_code=200,
    description="View your GAA staff credential.",
)
async def read_staff_card(
    *, session: SessionDep, current_user: CurrentUser
) -> StaffCard:
    return await service.card_for(session, current_user)


@router.get(
    "/setup/staff",
    response_model=list[StaffSetup],
    summary="Review staff onboarding",
    status_code=200,
    description="Review staff onboarding for a selected organisation or eligible unassigned accounts. Omitted organisation context retains the superuser-only legacy list. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
    responses={
        400: {
            "model": ApiError,
            "description": "Unassigned accounts cannot be combined with organisation context",
        }
    },
)
async def read_staff_setup(
    *,
    session: SessionDep,
    current_user: HrSetupUser,
    organisation_id: str | None = None,
    unassigned: bool = False,
) -> list[StaffSetup]:
    await service.require_setup_organisation(session, current_user, organisation_id)
    return await service.list_staff(session, organisation_id, unassigned=unassigned)


@router.put(
    "/setup/staff/{user_id}",
    response_model=Message,
    summary="Complete or update staff onboarding",
    status_code=200,
    description="Complete or update staff onboarding, including separately verified continuous service and probation facts with their HR source. Does not infer eligibility or alter role assignments. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
    responses={
        400: {
            "model": ApiError,
            "description": "Invalid grade, supervisor or recorded service facts",
        }
    },
)
async def update_staff_setup(
    *,
    session: SessionDep,
    current_user: HrSetupUser,
    user_id: uuid.UUID,
    body: StaffInput,
) -> Message:
    await service.save_staff(session, current_user, user_id, body)
    return Message(message="Staff setup saved")


@router.post(
    "/setup/staff/{user_id}/offboard",
    response_model=Message,
    summary="Invalidate staff credential and revoke access",
    status_code=200,
    description="Invalidate staff credential and revoke access. Needs hr.setup.manage for the organisation; superusers may act for any organisation. Offboarding a superuser needs a superuser whose session passed two-step sign-in (403 otherwise). The last active superuser cannot be offboarded (409, generic text).",
    responses={
        status.HTTP_409_CONFLICT: {
            "model": ApiError,
            "description": "Setup conflict, or the account cannot be offboarded in its current state",
        },
    },
)
async def offboard_staff(
    *,
    session: SessionDep,
    current_user: HrSetupUser,
    user_id: uuid.UUID,
    token: TokenDep,
) -> Message:
    await service.offboard(session, current_user, user_id, token=token)
    return Message(
        message="Staff access revoked. Verify linked SURFACE and wis2box accounts are disabled."
    )


@router.post(
    "/setup/staff/{user_id}/balance",
    response_model=Message,
    summary="Record an audited leave balance adjustment",
    status_code=200,
    description="Record an audited leave balance adjustment. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
)
async def update_staff_balance(
    *,
    session: SessionDep,
    current_user: HrSetupUser,
    user_id: uuid.UUID,
    body: BalanceInput,
) -> Message:
    await service.set_balance(session, current_user, user_id, body)
    return Message(message="Balance adjustment recorded")


@router.post(
    "/setup/staff/balances/import",
    response_model=BalanceImportResult,
    summary="Validate or apply opening leave balances from a CSV export",
    status_code=200,
    description=(
        "Reads a CSV with employee_number, leave_type and balance columns (other "
        "columns are ignored), checks every row, and posts through the leave ledger "
        "only when apply is true and every row is valid. Needs hr.setup.manage for "
        "the organisation named in the request; superusers may act for any organisation."
    ),
)
async def import_staff_balances(
    *, session: SessionDep, current_user: HrSetupUser, body: BalanceImportRequest
) -> BalanceImportResult:
    return await balance_import.import_opening_balances(session, current_user, body)


@router.get(
    "/setup/departments",
    response_model=list[DepartmentSetup],
    summary="List department names for HR setup",
    status_code=200,
    description="List departments, with their organisation, for HR setup. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
)
async def read_setup_departments(
    *,
    session: SessionDep,
    current_user: HrSetupUser,
    organisation_id: str | None = None,
) -> list[Department]:
    return await service.read_setup_departments(
        session=session, current_user=current_user, organisation_id=organisation_id
    )


@router.get(
    "/setup/grades",
    response_model=list[GradeSetup],
    summary="List editable grade definitions",
    status_code=200,
    description="List editable grade definitions, optionally filtered by the employer organisation owning their departments. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
)
async def read_setup_grades(
    *,
    session: SessionDep,
    current_user: HrSetupUser,
    organisation_id: str | None = None,
) -> list[Grade]:
    return await service.read_setup_grades(
        session=session, current_user=current_user, organisation_id=organisation_id
    )


@router.put(
    "/setup/grades/{grade_id}",
    response_model=GradeSetup,
    summary="Create or update a grade",
    status_code=200,
    description="Create or update a grade. Grade codes are unique within a department. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
    responses={
        409: {
            "model": ApiError,
            "description": "Grade conflicts with the current department configuration",
        }
    },
)
async def update_setup_grade(
    *, session: SessionDep, current_user: HrSetupUser, grade_id: str, body: GradeInput
) -> Grade:
    return await service.save_grade(session, current_user, grade_id, body)


@router.get(
    "/setup/policies",
    response_model=list[PolicyPublic],
    summary="List approval policies",
    status_code=200,
    description="List approval policies, optionally restricted to HR departments in a selected employer organisation. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
)
async def read_setup_policies(
    *,
    session: SessionDep,
    current_user: HrSetupUser,
    organisation_id: str | None = None,
) -> list[ApprovalPolicy]:
    return await service.read_setup_policies(
        session=session, current_user=current_user, organisation_id=organisation_id
    )


@router.put(
    "/setup/policies/{key}",
    response_model=PolicyPublic,
    summary="Configure approval policy for future submissions",
    status_code=200,
    description="Configure approval policy for future submissions. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
)
async def update_setup_policy(
    *, session: SessionDep, current_user: HrSetupUser, key: str, body: PolicyInput
) -> ApprovalPolicy:
    return await service.update_setup_policy(
        session=session, current_user=current_user, key=key, body=body
    )


@router.get(
    "/setup/roles",
    response_model=list[RoleConfiguration],
    summary="Review modular role permissions",
    status_code=200,
    description="Review modular role permissions.",
)
async def read_role_configuration(
    *, session: SessionDep, current_user: AdminUser
) -> list[RoleConfiguration]:
    return await service.read_role_configuration(
        session=session, current_user=current_user
    )


@router.put(
    "/setup/roles/{role_id}",
    response_model=RoleConfiguration,
    summary="Edit a role permission bundle",
    status_code=200,
    description="Edit a role permission bundle.",
)
async def update_role_configuration(
    *,
    session: SessionDep,
    current_user: AdminUser,
    _step_up: ConsoleStepUp,
    role_id: uuid.UUID,
    body: RolePermissionsInput,
    token: TokenDep,
) -> RoleConfiguration:
    from src.auth import step_up

    await step_up.require_step_up_for_console_roles(
        session,
        current_user,
        token,
        role_ids=[role_id],
        permission_keys=body.permission_keys,
    )
    return await service.update_role_configuration(
        session=session, current_user=current_user, role_id=role_id, body=body
    )


@router.post(
    "/setup/staff/{user_id}/approve-registration",
    response_model=Message,
    summary="Approve a verified staff registration",
    status_code=200,
    description="Administrator approves a registration after email verification or completed administrator-mediated activation and staff membership linkage. Grants only the staff role; elevated roles remain separately managed. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
)
async def approve_staff_registration(
    *, session: SessionDep, current_user: HrSetupUser, user_id: uuid.UUID
) -> Message:
    await service.approve_registration(session, current_user, user_id)
    return Message(message="Staff registration approved")


@router.get(
    "/product-access/me",
    response_model=ProductAccessCurrent,
    status_code=200,
    summary="Read current authored product access",
    description="Evaluate current GMS employment grade and per-product policies. CAP permissions are independent.",
)
async def read_product_access(
    *, session: SessionDep, current_user: CurrentUser
) -> ProductAccessCurrent:
    return ProductAccessCurrent(
        allowed_kinds=await product_access.allowed_kinds(session, current_user)
    )


@router.get(
    "/setup/product-access",
    response_model=list[ProductAccessPublic],
    status_code=200,
    summary="Review authored product grade policies",
    description="List the allowed GMS grades for each authored product. Administrators only.",
)
async def read_product_policies(
    *, session: SessionDep, current_user: AdminUser
) -> list[ProductAccessPublic]:
    service.require_admin(current_user)
    return await product_access.policies(session)


@router.put(
    "/setup/product-access/{kind}",
    response_model=ProductAccessPublic,
    status_code=200,
    responses={
        400: {
            "model": ApiError,
            "description": "Unknown product kind or inactive/non-GMS grade",
        },
        401: {"model": ApiError, "description": "Authentication required"},
        403: {
            "model": ApiError,
            "description": "Administrator access required, or `step_up_required`",
        },
    },
    summary="Configure authored product grade access",
    description="Replace one product's allowed GMS grades and record an audit event. An empty list permits only superusers. CAP is unchanged. Needs a recent step-up (403 `step_up_required`; the GMS portal's own session is exempt until ADR-0070 step 6).",
)
async def update_product_policy(
    *,
    session: SessionDep,
    current_user: AdminUser,
    token: TokenDep,
    kind: str,
    body: ProductAccessInput,
) -> ProductAccessPublic:
    # Who may open a product is access configuration (ADR-0070 section 3); the GMS
    # portal's own session keeps its temporary exemption (#2274).
    await step_up.require_step_up_on_console(session, current_user, token)
    return await product_access.save_policy(session, current_user, kind, body)


@router.get(
    "/setup/catalogue",
    response_model=CataloguePreview,
    summary="Preview missing GMS reference data",
    description="Preview missing ingested grades, approval policies and workflow templates without changing records. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
    status_code=200,
)
async def preview_catalogue(
    *, session: SessionDep, current_user: HrSetupUser, department_id: str
) -> CataloguePreview:
    return await catalogue.preview(session, current_user, department_id)


@router.post(
    "/setup/catalogue",
    response_model=CataloguePreview,
    summary="Import missing GMS reference data",
    description="Add only missing GMS reference data atomically; preserve existing records and reject conflicts. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
    status_code=200,
)
async def import_catalogue(
    *, session: SessionDep, current_user: HrSetupUser, body: CatalogueApply
) -> CataloguePreview:
    return await catalogue.apply(session, current_user, body.department_id)
