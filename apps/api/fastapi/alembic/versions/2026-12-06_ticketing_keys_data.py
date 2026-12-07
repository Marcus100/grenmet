"""Rename the printix permission keys, roles, grants and app keys to ticketing (issue #2851, D1).

A reversible data change, not a schema change. It renames in place, so holders keep
their access: role links point at ids, not names. The ``printix`` schema and the
ticket tables are untouched.

- permission keys and their derived entity/action/access columns;
- role names ``printix-member``, ``printix-organiser``, ``printix-gate-lead``;
- organisation role-bundle keys on ``org.membership_grant.role_key``;
- organisation entitlements and app connections ``printix`` -> ``ticketing``;
- revokes live sessions with ``app_name = 'printix'``. This cannot be undone:
  downgrading restores the names, not the sessions. Organisers sign in again once.

Each rename skips a row whose target already exists, so a repeat run changes nothing.
Audit rows are append-only and are not touched.

Revision ID: ticketingkeys20261206
Revises: ticketingschema20261206
"""

from alembic import op

revision = "ticketingkeys20261206"
down_revision = "ticketingschema20261206"
branch_labels = None
depends_on = None

UPGRADE_SQL = [
    # Permission keys with their derived descriptive columns (auth.permissions._derive_columns).
    """UPDATE permission SET key = 'ticketing.manage', entity = 'ticketing', action = 'manage', access = 'any'
       WHERE key = 'printix.manage' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'ticketing.manage')""",
    """UPDATE permission SET key = 'ticketing.events.manage', entity = 'ticketing', action = 'events', access = 'manage'
       WHERE key = 'printix.events.manage' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'ticketing.events.manage')""",
    """UPDATE permission SET key = 'ticketing.gates.manage', entity = 'ticketing', action = 'gates', access = 'manage'
       WHERE key = 'printix.gates.manage' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'ticketing.gates.manage')""",
    """UPDATE permission SET key = 'ticketing.team.manage', entity = 'ticketing', action = 'team', access = 'manage'
       WHERE key = 'printix.team.manage' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'ticketing.team.manage')""",
    """UPDATE permission SET key = 'app.ticketing.access', entity = 'app', action = 'ticketing', access = 'access'
       WHERE key = 'app.printix.access' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'app.ticketing.access')""",
    # Role names (links are by id, so holders keep their roles).
    """UPDATE role SET name = 'ticketing-member' WHERE name = 'printix-member'
       AND NOT EXISTS (SELECT 1 FROM role WHERE name = 'ticketing-member')""",
    """UPDATE role SET name = 'ticketing-organiser' WHERE name = 'printix-organiser'
       AND NOT EXISTS (SELECT 1 FROM role WHERE name = 'ticketing-organiser')""",
    """UPDATE role SET name = 'ticketing-gate-lead' WHERE name = 'printix-gate-lead'
       AND NOT EXISTS (SELECT 1 FROM role WHERE name = 'ticketing-gate-lead')""",
    # Organisation role bundles held as grants.
    "UPDATE org.membership_grant SET role_key = 'ticketing-organiser' WHERE role_key = 'printix-organiser'",
    "UPDATE org.membership_grant SET role_key = 'ticketing-gate-lead' WHERE role_key = 'printix-gate-lead'",
    # Organisation entitlements, one per organisation.
    """UPDATE org.organisation_app AS oa SET app_key = 'ticketing' WHERE oa.app_key = 'printix'
       AND NOT EXISTS (SELECT 1 FROM org.organisation_app AS o2
                       WHERE o2.organisation_id = oa.organisation_id AND o2.app_key = 'ticketing')""",
    # Connected-app records (none expected for this app: it is not self-service).
    "UPDATE app_connection SET app_key = 'ticketing' WHERE app_key = 'printix'",
    # Live Printix sessions end. Not reversible.
    "UPDATE session SET revoked_at = now() WHERE app_name = 'printix' AND revoked_at IS NULL",
]

DOWNGRADE_SQL = [
    """UPDATE permission SET key = 'printix.manage', entity = 'printix', action = 'manage', access = 'any'
       WHERE key = 'ticketing.manage' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'printix.manage')""",
    """UPDATE permission SET key = 'printix.events.manage', entity = 'printix', action = 'events', access = 'manage'
       WHERE key = 'ticketing.events.manage' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'printix.events.manage')""",
    """UPDATE permission SET key = 'printix.gates.manage', entity = 'printix', action = 'gates', access = 'manage'
       WHERE key = 'ticketing.gates.manage' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'printix.gates.manage')""",
    """UPDATE permission SET key = 'printix.team.manage', entity = 'printix', action = 'team', access = 'manage'
       WHERE key = 'ticketing.team.manage' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'printix.team.manage')""",
    """UPDATE permission SET key = 'app.printix.access', entity = 'app', action = 'printix', access = 'access'
       WHERE key = 'app.ticketing.access' AND NOT EXISTS (SELECT 1 FROM permission WHERE key = 'app.printix.access')""",
    """UPDATE role SET name = 'printix-member' WHERE name = 'ticketing-member'
       AND NOT EXISTS (SELECT 1 FROM role WHERE name = 'printix-member')""",
    """UPDATE role SET name = 'printix-organiser' WHERE name = 'ticketing-organiser'
       AND NOT EXISTS (SELECT 1 FROM role WHERE name = 'printix-organiser')""",
    """UPDATE role SET name = 'printix-gate-lead' WHERE name = 'ticketing-gate-lead'
       AND NOT EXISTS (SELECT 1 FROM role WHERE name = 'printix-gate-lead')""",
    "UPDATE org.membership_grant SET role_key = 'printix-organiser' WHERE role_key = 'ticketing-organiser'",
    "UPDATE org.membership_grant SET role_key = 'printix-gate-lead' WHERE role_key = 'ticketing-gate-lead'",
    """UPDATE org.organisation_app AS oa SET app_key = 'printix' WHERE oa.app_key = 'ticketing'
       AND NOT EXISTS (SELECT 1 FROM org.organisation_app AS o2
                       WHERE o2.organisation_id = oa.organisation_id AND o2.app_key = 'printix')""",
    "UPDATE app_connection SET app_key = 'printix' WHERE app_key = 'ticketing'",
]


def upgrade() -> None:
    for statement in UPGRADE_SQL:
        op.execute(statement)  # migration-safety: no destructive ops


def downgrade() -> None:
    # Sessions revoked by the upgrade stay revoked.
    for statement in DOWNGRADE_SQL:
        op.execute(statement)
