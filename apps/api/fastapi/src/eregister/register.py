"""What the eregister module adds to the app (ADR-0031 manifest).

Routers and permission keys so far (#2873): its models and registrations
are still wired in ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef

DOMAIN = Domain(
    name="eregister",
    mounts=(Mount("eregister.eregister", "src.eregister.router:router"),),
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
