"""Default approval workflows of a department (#2873).

Moved from ``src/baseline/catalogue.py`` and ``src/baseline/seed.py``: baseline
asks for them through ``src.baseline.setup_hooks`` and HR registers them
(``src/hr/baseline_setup.py``). Each default has three stages: supervisor
approval and manager review in the department, then HR recording across the
organisation.
"""

import uuid
from collections.abc import Mapping

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from src.auth.models import Role, RoleAssignmentScope
from src.hr.workflow.models import (
    DEPARTMENT_WORKFLOW_TYPES,
    WorkflowStepTemplate,
    WorkflowTemplate,
    WorkflowType,
)

KINDS: tuple[str, ...] = tuple(kind.value for kind in DEPARTMENT_WORKFLOW_TYPES)
STAGE_ROLES = ("hr-supervisor", "management", "hr-recorder")


def _stage(template_id: uuid.UUID, order: int, role: Role) -> WorkflowStepTemplate:
    return WorkflowStepTemplate(
        workflow_template_id=template_id,
        step_order=order,
        required_role_id=role.id,
        label=("Supervisor approval", "Manager review", "HR recording")[order - 1],
        purpose=("APPROVAL", "REVIEW", "RECORDING")[order - 1],
        is_required=order != 3,
        scope_enforced=True,
        required_scope=RoleAssignmentScope.ALL
        if order == 3
        else RoleAssignmentScope.DEPARTMENT,
    )


async def preview(
    session: AsyncSession, department_id: str
) -> tuple[list[str], list[str]]:
    """The workflow types this department lacks, and what must be reviewed first."""
    missing: list[str] = []
    conflicts: list[str] = []
    for kind in DEPARTMENT_WORKFLOW_TYPES:
        templates = (
            (
                await session.execute(
                    select(WorkflowTemplate).where(
                        WorkflowTemplate.department_id == department_id,
                        WorkflowTemplate.workflow_type == kind,
                    )
                )
            )
            .scalars()
            .all()
        )
        if not templates:
            missing.append(kind.value)
        elif not any(template.is_active for template in templates):
            conflicts.append(
                f"{kind.value} has only inactive workflows; review them before onboarding"
            )
        for template in (item for item in templates if item.is_active):
            steps = (
                (
                    await session.execute(
                        select(WorkflowStepTemplate).where(
                            WorkflowStepTemplate.workflow_template_id == template.id
                        )
                    )
                )
                .scalars()
                .all()
            )
            required_orders = sorted(
                {step.step_order for step in steps if step.is_required}
            )
            all_orders = sorted(step.step_order for step in steps)
            if not required_orders or all_orders != list(range(1, len(all_orders) + 1)):
                conflicts.append(
                    f"{kind.value} requires consecutive stages starting at 1 and a required approval stage"
                )
    if missing:
        for name in STAGE_ROLES:
            role = (
                (await session.execute(select(Role).where(Role.name == name)))
                .scalars()
                .first()
            )
            if role is None:
                conflicts.append(f"Required approval role is missing: {name}")
    return missing, conflicts


async def apply(session: AsyncSession, department_id: str, missing: list[str]) -> None:
    """Add the default workflow for each missing type (after ``preview``)."""
    for kind in missing:
        template = WorkflowTemplate(
            department_id=department_id,
            workflow_type=WorkflowType(kind),
            name=kind.replace("_", " ").title(),
        )
        session.add(template)
        await session.flush()
        for order, name in enumerate(STAGE_ROLES, 1):
            role = (
                (await session.execute(select(Role).where(Role.name == name)))
                .scalars()
                .one()
            )
            session.add(_stage(template.id, order, role))


def seed(session: Session, department_id: str, roles: Mapping[str, Role]) -> None:
    """Add every missing default during the create-once production seed."""
    for kind in DEPARTMENT_WORKFLOW_TYPES:
        template = (
            session.execute(
                select(WorkflowTemplate).where(
                    WorkflowTemplate.department_id == department_id,
                    WorkflowTemplate.workflow_type == kind,
                    WorkflowTemplate.is_active.is_(True),
                )
            )
            .scalars()
            .first()
        )
        if template is None:
            template = WorkflowTemplate(
                department_id=department_id,
                workflow_type=kind,
                name=kind.value.replace("_", " ").title(),
            )
            session.add(template)
            session.flush()
            for order, name in enumerate(STAGE_ROLES, 1):
                session.add(_stage(template.id, order, roles[name]))
