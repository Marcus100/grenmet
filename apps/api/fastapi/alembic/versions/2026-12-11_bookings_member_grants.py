"""Grant the Bookings member bundle to every existing member (#3424 B7).

Customer notes were open to any signed-in member. They now need
``bookings.notes.read`` and ``bookings.notes.write``, which the ``bookings-member``
bundle holds. So that nobody loses access on deploy, this grants the bundle to every
active member of each organisation that holds the Bookings entitlement. New members get
it when they join (``grants.ensure_default_grants``). Idempotent: a member who has ever
had the bundle, even a revoked one, is skipped. The downgrade ends only the grants this
migration wrote (no granter, no expiry, still live).

Revision ID: bookingsmembergrants20261211
Revises: hrsetupsplits20261211
"""

import sqlalchemy as sa

from alembic import op

revision = "bookingsmembergrants20261211"
down_revision = "hrsetupsplits20261211"
branch_labels = None
depends_on = None

ROLE_KEY = "bookings-member"


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            INSERT INTO org.membership_grant
                (id, membership_id, organisation_id, role_key, granted_at)
            SELECT 'grant_' || substr(md5(random()::text || clock_timestamp()::text || m.id), 1, 16),
                   m.id, m.organisation_id, CAST(:role_key AS varchar), NOW()
            FROM org.membership m
            JOIN org.organisation_app a
              ON a.organisation_id = m.organisation_id
             AND a.app_key = 'bookings' AND a.enabled
            WHERE m.status = 'active'
              AND NOT EXISTS (
                  SELECT 1 FROM org.membership_grant g
                  WHERE g.membership_id = m.id AND g.role_key = :role_key
              )
            ON CONFLICT DO NOTHING
            """
        ).bindparams(role_key=ROLE_KEY)
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE org.membership_grant
            SET revoked_at = NOW()
            WHERE role_key = :role_key
              AND granted_by IS NULL
              AND expires_at IS NULL
              AND revoked_at IS NULL
            """
        ).bindparams(role_key=ROLE_KEY)
    )
