"""Contacts: an index on ``email_hash`` alone for the claim lookup (issue #2447).

Additive, one non-unique index on ``org.contact (email_hash)``. The claim flow
(``bookings.claims.list_claimable``) finds a person's contacts across every
business by the hash of their verified account email. The unique key
``(organisation_id, email_hash)`` leads with the organisation, so it cannot serve a
lookup that has no organisation.

The index is built concurrently so writes to ``org.contact``, which sit on the
booking path, are not blocked. A concurrent build that fails leaves an INVALID
index; the upgrade drops such a leftover before it builds, so a re-run recovers on
its own. The downgrade drops the index only.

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
    bind = op.get_bind()
    with op.get_context().autocommit_block():
        # Lock waits are bounded for this session only; the block commits the
        # migration transaction, so a SET LOCAL before it would not apply.
        bind.exec_driver_sql("SET lock_timeout = '5s'")
        try:
            invalid = bind.exec_driver_sql(
                "SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid "
                "JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = 'org' AND c.relname = 'contact_email_hash_idx' "
                "AND NOT i.indisvalid"
            ).first()
            if invalid is not None:
                bind.exec_driver_sql(
                    "DROP INDEX CONCURRENTLY IF EXISTS org.contact_email_hash_idx"
                )
            op.create_index(
                op.f(INDEX),
                "contact",
                ["email_hash"],
                schema="org",
                postgresql_concurrently=True,
                if_not_exists=True,
            )
        finally:
            bind.exec_driver_sql("RESET lock_timeout")


def downgrade() -> None:
    # A plain DROP INDEX, not CONCURRENTLY: tests call this function outside an
    # Alembic transaction, where autocommit_block asserts. It takes a brief exclusive
    # lock on org.contact, so the wait is bounded: a rollback that cannot get the lock
    # in 5 seconds fails fast instead of queueing readers and writers behind it.
    bind = op.get_bind()
    bind.exec_driver_sql("SET lock_timeout = '5s'")
    try:
        op.drop_index(op.f(INDEX), table_name="contact", schema="org", if_exists=True)
    finally:
        bind.exec_driver_sql("RESET lock_timeout")
