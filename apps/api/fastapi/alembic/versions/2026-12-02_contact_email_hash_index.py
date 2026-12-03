"""Contacts: an index on ``email_hash`` alone for the claim lookup (issue #2447).

Additive, one non-unique index on ``org.contact (email_hash)``. The claim flow
(``bookings.claims.list_claimable``) finds a person's contacts across every
business by the hash of their verified account email. The unique key
``(organisation_id, email_hash)`` leads with the organisation, so it cannot serve a
lookup that has no organisation.

The index is built concurrently so writes to ``org.contact``, which sit on the
booking path, are not blocked. A concurrent build can fail and leave an INVALID
index: drop it (``DROP INDEX CONCURRENTLY``) and rerun the build before relying on
it. The downgrade drops the index only.

Revision ID: contactemailhashidx20261202
Revises: authsessionstepup20261201
"""

from alembic import op

revision = "contactemailhashidx20261202"
down_revision = "authsessionstepup20261201"
branch_labels = None
depends_on = None

#: Final name (``op.f``): the metadata naming convention would rename it.
INDEX = "contact_email_hash_idx"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    with op.get_context().autocommit_block():
        op.create_index(
            op.f(INDEX),
            "contact",
            ["email_hash"],
            schema="org",
            postgresql_concurrently=True,
            if_not_exists=True,
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.drop_index(
            op.f(INDEX),
            table_name="contact",
            schema="org",
            postgresql_concurrently=True,
            if_exists=True,
        )
