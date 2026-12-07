"""What the baseline module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="baseline",
    permissions=(
        # HR setup (baseline routes). Held by an organisation's HR admins, and used for
        # that organisation only (issue #1080); superusers keep every organisation.
        PermissionDef(
            "hr.setup.manage",
            "Set up HR for the organisation you administer: staff onboarding, grades, approval policies, leave balances and the GMS catalogue",
        ),
    ),
)
