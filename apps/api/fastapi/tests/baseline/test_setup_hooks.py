"""Baseline asks products for their bootstrap defaults through hooks (#2873)."""

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

import src.database  # noqa: F401 - runs the manifest registrations
from src.baseline import catalogue, setup_hooks
from src.baseline.seed import seed_baseline
from src.hr import baseline_setup
from src.hr.workflow.models import WorkflowTemplate
from tests.baseline.test_catalogue import setup


def test_hr_installs_its_defaults() -> None:
    assert baseline_setup.GAA_PAY_ITEMS in setup_hooks.organisation_seeds()
    assert setup_hooks.department_workflows() is baseline_setup.DEPARTMENT_WORKFLOWS


def test_one_seed_per_name() -> None:
    setup_hooks.register_organisation_seed(baseline_setup.GAA_PAY_ITEMS)
    other = setup_hooks.OrganisationSeed(
        name=baseline_setup.GAA_PAY_ITEMS.name,
        sync=lambda _session: None,
        async_=baseline_setup.GAA_PAY_ITEMS.async_,
    )
    with pytest.raises(ValueError, match="already registered"):
        setup_hooks.register_organisation_seed(other)


def test_one_owner_of_department_workflows() -> None:
    setup_hooks.set_department_workflows(baseline_setup.DEPARTMENT_WORKFLOWS)
    other = setup_hooks.DepartmentWorkflows(
        kinds=(),
        preview=baseline_setup.DEPARTMENT_WORKFLOWS.preview,
        apply=baseline_setup.DEPARTMENT_WORKFLOWS.apply,
        seed=baseline_setup.DEPARTMENT_WORKFLOWS.seed,
    )
    with pytest.raises(ValueError, match="already registered"):
        setup_hooks.set_department_workflows(other)
    assert setup_hooks.department_workflows() is baseline_setup.DEPARTMENT_WORKFLOWS


@pytest.mark.asyncio
async def test_catalogue_without_hr_seeds_grades_only(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(setup_hooks, "_department_workflows", [])
    actor = await setup(db_async)
    preview = await catalogue.preview(db_async, actor, "meteorological_department")
    assert preview.missing_workflow_types == []
    assert preview.missing_policy_keys == ["cap"]
    assert len(preview.missing_grade_ids) == 6
    await catalogue.apply(db_async, actor, "meteorological_department")
    assert not (await db_async.execute(select(WorkflowTemplate))).scalars().all()


def test_production_seed_refuses_without_hr(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(setup_hooks, "_department_workflows", [])
    with pytest.raises(ValueError, match="HR department workflows"):
        seed_baseline(Session(), {"people": []}, apply=True)
