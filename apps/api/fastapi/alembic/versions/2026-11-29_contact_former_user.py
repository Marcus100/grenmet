"""Contacts: keep a pseudonymous handle when an account is deleted (#2007).

Additive: one nullable column on ``org.contact`` and its index.

- ``contact.former_user_id`` (nullable UUID): the Barrels ID the contact was linked
  to before that account was deleted. The account row is anonymised but kept, so
  this id still finds every contact a deleted person had, for a later erasure
  request. Every existing row is NULL: accounts deleted before this column existed
  left no handle.
- ``org_contact_former_user_id_idx``: built concurrently, because contacts are
  written on every booking and order.

The downgrade drops the index and the column and nothing else.

Revision ID: contactformeruser20261129
Revises: bookingrebook20261129
"""

import sqlalchemy as sa

from alembic import op

revision = "contactformeruser20261129"
down_revision = "bookingrebook20261129"
branch_labels = None
depends_on = None

_SCHEMA = "org"
_INDEX = "org_contact_former_user_id_idx"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.add_column(
        "contact",
        sa.Column("former_user_id", sa.Uuid(), nullable=True),
        schema=_SCHEMA,
    )
    with op.get_context().autocommit_block():
        op.create_index(
            _INDEX,
            "contact",
            ["former_user_id"],
            schema=_SCHEMA,
            postgresql_concurrently=True,
        )


def downgrade() -> None:
    op.drop_index(_INDEX, table_name="contact", schema=_SCHEMA)
    op.drop_column("contact", "former_user_id", schema=_SCHEMA)
