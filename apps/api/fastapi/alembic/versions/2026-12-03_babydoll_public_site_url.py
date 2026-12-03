"""Babydoll public site: point the row at the live domain (ops #2034).

Data only. The ``babydoll`` public site was seeded when the Babydoll site lived on
``https://babydoll.barrels.gd``. That host has 301-redirected to
``https://babydollbeautybar.com`` since 26 Nov 2026, and the Babydoll seed only
creates the row, so production kept the old value.

The upgrade changes ``site_url`` only while it still holds the old host. A fresh
database (no row) and a database already fixed are both no-ops. No DDL, no row is
deleted or created.

The downgrade restores the old host only where the new host is still present, so
an address someone set by hand is never overwritten.

Revision ID: babydollsiteurl20261203
Revises: bookingsrls20261202
"""

from alembic import op

revision = "babydollsiteurl20261203"
down_revision = "bookingsrls20261202"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(
        """
        UPDATE org.public_site
        SET site_url = 'https://babydollbeautybar.com',
            updated_at = (now() AT TIME ZONE 'utc')
        WHERE key = 'babydoll' AND site_url = 'https://babydoll.barrels.gd'
        """
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(
        """
        UPDATE org.public_site
        SET site_url = 'https://babydoll.barrels.gd',
            updated_at = (now() AT TIME ZONE 'utc')
        WHERE key = 'babydoll' AND site_url = 'https://babydollbeautybar.com'
        """
    )
