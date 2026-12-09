"""HR defaults for the production bootstrap (#2873).

Baseline defines the hooks (``src.baseline.setup_hooks``) and imports no HR
code; HR installs these at startup (``registrations`` in ``src/hr/register.py``):
the GAA pay items when the installation organisation is seeded, and the
default approval workflows of a department.
"""

from src.baseline import setup_hooks
from src.hr.payroll.catalogue import seed_gaa_pay_items, seed_gaa_pay_items_async
from src.hr.workflow import department_defaults

GAA_PAY_ITEMS = setup_hooks.OrganisationSeed(
    name="hr.gaa_pay_items",
    sync=seed_gaa_pay_items,
    async_=seed_gaa_pay_items_async,
)

DEPARTMENT_WORKFLOWS = setup_hooks.DepartmentWorkflows(
    kinds=department_defaults.KINDS,
    preview=department_defaults.preview,
    apply=department_defaults.apply,
    seed=department_defaults.seed,
)


def register() -> None:
    setup_hooks.register_organisation_seed(GAA_PAY_ITEMS)
    setup_hooks.set_department_workflows(DEPARTMENT_WORKFLOWS)
