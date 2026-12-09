"""What the contacts domain adds to the app (ADR-0031 manifest).

Import paths only: ``src.database`` reads this file (see ``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef

DOMAIN = Domain(
    name="contacts",
    mounts=(Mount("contacts.contacts", "src.contacts.router:router"),),
    schemas=("org",),
    model_modules=("src.contacts.models",),
    registrations=("src.contacts.audit",),
    permissions=(
        # Organisation API-key scopes (ADR-0029): the key is the scope.
        PermissionDef(
            "contacts.read",
            "API key: read Barrels Contacts data",
            binding="organisation",
            entitlement="contacts",
        ),
        PermissionDef(
            "contacts.write",
            "API key: change Barrels Contacts data",
            binding="organisation",
            entitlement="contacts",
        ),
    ),
)
