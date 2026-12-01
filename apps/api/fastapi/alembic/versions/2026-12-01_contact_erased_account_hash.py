"""Contacts: a keyed hash of the linked account, kept on erasure (issue #2235).

Additive: one nullable column, ``org.contact.erased_account_hash``. It is written only
by erasure, as ``hash_account_id`` (HMAC-SHA256 with the server key, over a prefixed
account id), so the raw id is never kept. Organiser reads use it to keep hiding an
erased buyer whose account later changes its email.

No backfill: the account id of a contact erased before this revision is already gone
(erasure cleared it), so those contacts stay NULL and match on their email hash only.

The downgrade drops the column only.

Revision ID: contacterasedaccount20261201
Revises: bookingexternalinvalid20261201
"""

import sqlalchemy as sa

from alembic import op

revision = "contacterasedaccount20261201"
down_revision = "bookingexternalinvalid20261201"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.add_column(
        "contact",
        sa.Column("erased_account_hash", sa.String(length=64), nullable=True),
        schema="org",
    )


def downgrade() -> None:
    op.drop_column("contact", "erased_account_hash", schema="org")
