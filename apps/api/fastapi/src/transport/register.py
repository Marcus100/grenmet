"""What the transport module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="transport",
    permissions=(
        # Transport — staff bus service (admin portal, driver app, staff app)
        PermissionDef("transport.view", "View the bus admin portal"),
        PermissionDef("transport.ride", "Register for and ride the staff bus"),
        PermissionDef("transport.drive", "Operate runs in the bus driver app"),
        PermissionDef(
            "transport.timetable.manage",
            "Edit routes, stops and timetable drafts",
        ),
        PermissionDef(
            "transport.timetable.publish",
            "Publish a timetable draft with an effective date",
        ),
        PermissionDef(
            "transport.fleet.manage", "Manage buses, drivers and inspections"
        ),
        PermissionDef(
            "transport.dispatch.manage", "Assign buses and drivers to runs; cancel runs"
        ),
        PermissionDef(
            "transport.riders.approve", "Approve or suspend rider registrations"
        ),
        PermissionDef(
            "transport.reports.manage", "Triage and resolve bus incident reports"
        ),
        PermissionDef("transport.alerts.post", "Post and end bus service alerts"),
        PermissionDef(
            "transport.analytics.view",
            "View bus analytics and the contractor scorecard",
        ),
    ),
)
