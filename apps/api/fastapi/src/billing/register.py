"""What the billing module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="billing",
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
