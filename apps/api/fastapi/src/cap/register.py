"""What the cap module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="cap",
    permissions=(
        # CAP — alert lifecycle
        PermissionDef("cap.alert.create", "Create CAP alerts"),
        PermissionDef("cap.alert.edit", "Edit CAP alerts"),
        PermissionDef("cap.alert.submit", "Submit CAP alerts for approval"),
        PermissionDef("cap.alert.approve", "Approve CAP alerts"),
        PermissionDef("cap.alert.publish", "Publish CAP alerts"),
        PermissionDef(
            "cap.alert.publish_emergency",
            "Emergency-publish CAP alerts without approval (duty supervisor; audited)",
        ),
        PermissionDef("cap.alert.read", "Read CAP alerts"),
        # CAP — administration
        PermissionDef("cap.integrations.manage", "Manage CAP integrations"),
        PermissionDef("cap.settings.manage", "Manage CAP settings"),
        PermissionDef(
            "cap.library.manage",
            "Edit the hazard library and impact-based matrix (impacts, responses, thresholds); approval needs a different reviewer holding cap.library.manage and cap.alert.approve",
        ),
        PermissionDef("cap.feed.manage", "Manage external CAP feed sources"),
    ),
)
