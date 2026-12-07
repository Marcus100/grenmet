"""What the events module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="events",
    permissions=(
        # Barrels Events — app access is a permission; module keys narrow it further
        PermissionDef("app.events.access", "Sign in to Barrels Events"),
        PermissionDef(
            "events.member.write",
            "RSVP, save, follow, join groups, connect and message on Barrels Events",
        ),
        PermissionDef(
            "events.organiser.manage", "Create and manage events as an organiser"
        ),
        PermissionDef(
            "events.moderate", "Review reports and resident event suggestions"
        ),
        # Barrels staff operations on any organiser's events (ADR-0050). Global keys
        # held through a role assignment only (``policy.has_role_permission``); a
        # superuser has none implicitly and there is no staff team-management key.
        PermissionDef(
            "events.ops.door",
            "Staff: admit tickets and see the door list for any organiser's event",
        ),
        PermissionDef(
            "events.ops.till",
            "Staff: take payments at the till for any organiser's event (needs two-step sign-in)",
        ),
        PermissionDef(
            "events.ops.refunds",
            "Staff: refund and cancel orders for any organiser's event (needs two-step sign-in)",
        ),
        PermissionDef(
            "events.ops.settlement",
            "Staff: read orders and settlement for any organiser's event (needs two-step sign-in)",
        ),
        PermissionDef(
            "events.ops.listings",
            "Staff: cancel any organiser's event (needs two-step sign-in)",
        ),
        # Organisation-bound keys (ADR-0044): held inside one organisation through
        # its membership, never through a staff role. Role bundles arrive in S1.
        PermissionDef(
            "events.listings.manage",
            "Create, edit, publish, cancel and postpone the organisation's events",
            binding="organisation",
        ),
        PermissionDef(
            "events.door.scan",
            "Admit tickets at the door and see the door manifest",
            binding="organisation",
        ),
        PermissionDef(
            "events.tickets.sell",
            "Sell tickets for cash at the outlet and run your own till",
            binding="organisation",
        ),
        PermissionDef(
            "events.refunds.issue",
            "Record manual refunds of outlet tickets",
            binding="organisation",
        ),
        PermissionDef(
            "events.settlement.view",
            "View event settlement and download the settlement CSV",
            binding="organisation",
        ),
        PermissionDef(
            "events.team.manage",
            "Give organisation members Events roles you hold yourself",
            binding="organisation",
        ),
    ),
)
