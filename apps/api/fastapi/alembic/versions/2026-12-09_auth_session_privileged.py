"""auth session privileged flag

Revision ID: authsessionprivileged20261209
Revises: eregsendpolicy20261208

#2915. Additive: one boolean on ``session`` marking a session whose person holds
privileged access, so the privileged lifetimes (12 hours, 30 minutes idle) apply to
it whatever its app. Existing rows get false; the next access-token exchange or
refresh raises it for a privileged person. Downgrade drops the column only.
"""

import sqlalchemy as sa

from alembic import op

revision = "authsessionprivileged20261209"
down_revision = "eregsendpolicy20261208"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "session",
        sa.Column(
            "privileged", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )


def downgrade() -> None:
    op.drop_column("session", "privileged")
