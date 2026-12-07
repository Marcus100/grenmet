"""What the eregister module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="eregister",
    permissions=(
        # eRegister
        PermissionDef(
            "eregister.observe",
            "Record, approve and correct register observations and read the register; approving sends the observation to WIS2 and email (the observer)",
        ),
        PermissionDef(
            "eregister.send",
            "Email a register observation or queue it for WIS2 by hand (approval sends it automatically)",
        ),
        PermissionDef(
            "eregister.qc",
            "Accept, reject or reopen a register observation and change station settings (QC; reviewing another observer's record is optional)",
        ),
    ),
)
