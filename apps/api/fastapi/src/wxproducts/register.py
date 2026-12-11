"""What the wxproducts module adds to the app (ADR-0031 manifest).

Routers and permission keys so far (#2873): its models and registrations
are still wired in ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef

DOMAIN = Domain(
    name="wxproducts",
    mounts=(Mount("wxproducts.wxproducts", "src.wxproducts.router:router"),),
    # The source of aerodrome reports for other modules (#2888).
    # Aerodrome report handlers; the newsletter forecast (subscriptions imports
    # no wxProducts code, #2873).
    registrations=(
        "src.wxproducts.aerodrome_reports",
        "src.wxproducts.newsletter_source",
    ),
    permissions=(
        # GMS tropical systems: renaming, linking, merging, closing or reopening a
        # tracked system (owner decision 29 Nov 2026). Separate from outlook access.
        PermissionDef(
            "wxproducts.systems.manage",
            "Rename, link NHC identifiers, merge, close or reopen a tracked tropical system (outlook access alone does not allow it)",
        ),
        PermissionDef(
            "wxproducts.products.export",
            "Download published weather products as CSV or JSON for a date range (names the forecasters)",
        ),
    ),
    # Time-based GMS notifications, every five minutes (run_gms_notification_sweeps).
    notification_sweeps=("src.wxproducts.gms_sweeps:run",),
)
