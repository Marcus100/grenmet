"""What the webhooks_out domain adds to the app (ADR-0031 manifest).

Import paths only: ``src.database`` reads this file (see ``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef

DOMAIN = Domain(
    name="webhooks_out",
    mounts=(Mount("webhooks_out.webhooks_out", "src.webhooks_out.router:router"),),
    schemas=("webhooks",),
    model_modules=("src.webhooks_out.models",),
    registrations=("src.webhooks_out.audit",),
    # Registers the webhook.deliver outbox handler.
    worker_modules=("src.webhooks_out.delivery",),
    permissions=(
        # Organisation API-key scopes (ADR-0029): the key is the scope.
        PermissionDef(
            "webhooks.read",
            "API key: read Barrels Webhooks data",
            binding="organisation",
            entitlement="webhooks",
        ),
        PermissionDef(
            "webhooks.write",
            "API key: change Barrels Webhooks data",
            binding="organisation",
            entitlement="webhooks",
        ),
        # Platform-wide (global) keys (#3424): were superuser-only. A superuser holds every
        # global key; elevated, so holders sign in with two-step verification.
        PermissionDef(
            "webhooks.admin.read",
            "List webhook endpoints across all organisations",
            risk="elevated",
        ),
        PermissionDef(
            "webhooks.admin.disable",
            "Disable any organisation's webhook endpoint",
            risk="elevated",
        ),
    ),
)
