"""What the subscriptions module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="subscriptions",
    permissions=(
        # Platform — mailing lists
        PermissionDef(
            "subscriptions.read",
            "See who signed up to each mailing list and Notify me list in the admin console (email, status and times; every read is logged)",
        ),
        PermissionDef(
            "newsletter.send_test",
            "Send a test copy of the GMS climate newsletter to one confirmed address",
        ),
    ),
)
