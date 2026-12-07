"""What the printix domain adds to the app (ADR-0031 manifest).

Import paths only: ``src.database`` reads this file (see ``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, WorkerJob

DOMAIN = Domain(
    name="ticketing",
    mounts=(
        Mount("ticketing.admin", "src.ticketing.admin_router:router"),
        Mount("ticketing.scanner", "src.ticketing.scanner_router:router"),
        Mount("ticketing.org", "src.ticketing.org_router:router"),
        Mount("ticketing.me", "src.ticketing.me_router:router"),
    ),
    schemas=("printix",),
    model_modules=("src.ticketing.models",),
    registrations=("src.ticketing.audit",),
    jobs=(
        # Nightly scan-log retention (ADR-0060): 90 days after an event closes.
        WorkerJob(
            "src.ticketing.jobs:purge_scan_log", cron={"hour": {3}, "minute": {40}}
        ),
    ),
)
