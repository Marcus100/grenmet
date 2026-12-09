"""Passkeys (ADR-0082, #3092).

Additive: one new table and four nullable columns on ``session``.

- ``passkey_credential``: one row per passkey (credential id, public key, sign count,
  transports, backup flags, AAGUID, nickname, user handle, timestamps). Account
  deletion and ``revoke_access_material`` delete the rows.
- ``session.mfa_method`` ("totp" or "passkey"), ``session.mfa_credential_id`` and
  ``session.step_up_credential_id`` and ``session.sign_in_credential_id``: which passkey gave each stamp, so removing a
  passkey clears exactly the sessions it verified. Every existing row is NULL.

The downgrade drops the columns and the table and nothing else.

Revision ID: passkeys20261208
Revises: totplaststep20261207
"""

import sqlalchemy as sa

from alembic import op

revision = "passkeys20261208"
down_revision = "totplaststep20261207"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "passkey_credential",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("credential_id", sa.LargeBinary(), nullable=False),
        sa.Column("public_key", sa.LargeBinary(), nullable=False),
        sa.Column("sign_count", sa.BigInteger(), nullable=False),
        sa.Column("transports", sa.JSON(), nullable=False),
        sa.Column("backup_eligible", sa.Boolean(), nullable=False),
        sa.Column("backup_state", sa.Boolean(), nullable=False),
        sa.Column("aaguid", sa.Uuid(), nullable=True),
        sa.Column("authenticator_name", sa.String(length=100), nullable=False),
        sa.Column("user_handle", sa.LargeBinary(), nullable=False),
        sa.Column("nickname", sa.String(length=60), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("last_used_at", sa.DateTime(), nullable=False),
        sa.Column("disabled_at", sa.DateTime(), nullable=True),
        sa.Column("tolerance_used", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["user.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("credential_id"),
    )
    op.create_index(
        "passkey_credential_user_id_idx",
        "passkey_credential",
        ["user_id"],
        unique=False,
    )
    op.add_column("session", sa.Column("mfa_method", sa.String(20), nullable=True))
    op.add_column("session", sa.Column("mfa_credential_id", sa.Uuid(), nullable=True))
    op.add_column(
        "session", sa.Column("step_up_credential_id", sa.Uuid(), nullable=True)
    )
    op.add_column(
        "session", sa.Column("sign_in_credential_id", sa.Uuid(), nullable=True)
    )
    op.create_index(
        "session_sign_in_credential_id_idx",
        "session",
        ["sign_in_credential_id"],
        unique=False,
    )
    op.create_index(
        "session_mfa_credential_id_idx", "session", ["mfa_credential_id"], unique=False
    )
    op.create_index(
        "session_step_up_credential_id_idx",
        "session",
        ["step_up_credential_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("session_sign_in_credential_id_idx", table_name="session")
    op.drop_column("session", "sign_in_credential_id")
    op.drop_index("session_step_up_credential_id_idx", table_name="session")
    op.drop_index("session_mfa_credential_id_idx", table_name="session")
    op.drop_column("session", "step_up_credential_id")
    op.drop_column("session", "mfa_credential_id")
    op.drop_column("session", "mfa_method")
    op.drop_index("passkey_credential_user_id_idx", table_name="passkey_credential")
    op.drop_table("passkey_credential")
