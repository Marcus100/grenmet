"""The last authenticator time step accepted per user (#2917).

Additive. ``user.totp_last_step`` lets a code be used once: a code for a time
step at or before it is a replay and is refused.

Revision ID: totplaststep20261207
Revises: mergephoneticketing20261207
"""

import sqlalchemy as sa

from alembic import op

revision = "totplaststep20261207"
down_revision = "mergephoneticketing20261207"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("user", sa.Column("totp_last_step", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("user", "totp_last_step")
