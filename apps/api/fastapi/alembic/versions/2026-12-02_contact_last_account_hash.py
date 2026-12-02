"""Contacts: a keyed hash of the account unlinked by an email change (issue #2297).

Additive: one nullable column, ``org.contact.last_account_hash``. It is written only
when an account changes its email and its contacts are unlinked, as
``hash_account_id`` (HMAC-SHA256 with the server key), so the raw id is never kept.
Erasure moves it into ``erased_account_hash`` when no account is linked, so organiser
reads keep hiding the erased buyer's unlinked orders.

No backfill: earlier unlinks kept nothing, so those contacts stay NULL.

The downgrade drops the column only.

Revision ID: contactlastaccount20261202
Revises: paymentsrefundon20261201
"""

import sqlalchemy as sa

from alembic import op

revision = "contactlastaccount20261202"
down_revision = "paymentsrefundon20261201"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.add_column(
        "contact",
        sa.Column("last_account_hash", sa.String(length=64), nullable=True),
        schema="org",
    )


def downgrade() -> None:
    op.drop_column("contact", "last_account_hash", schema="org")
