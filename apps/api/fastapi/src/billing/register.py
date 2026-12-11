"""What the billing module adds to the app (ADR-0031 manifest).

Routers and permission keys so far (#2873): its models and registrations
are still wired in ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef, WorkerJob

DOMAIN = Domain(
    name="billing",
    mounts=(
        Mount("billing.billing", "src.billing.router:router"),
        Mount("billing.invoices", "src.billing.invoice_router:router"),
    ),
    jobs=(
        # Extra-login quantity of running Bookings subscriptions (#2898), every 10 min.
        WorkerJob(
            "src.billing.jobs:sync_bookings_seats",
            cron={"minute": {0, 10, 20, 30, 40, 50}},
        ),
    ),
    permissions=(
        # Platform — Barrels invoicing (customers, invoices, payments, receivables)
        PermissionDef(
            "billing.manage",
            "Manage Barrels invoicing: customers, invoices, manual payments and receivables",
        ),
        PermissionDef(
            "billing.subscriptions.manage",
            "Start Barrels app subscription checkouts and see subscription status for an organisation (ADR-0065)",
        ),
    ),
)
