"""People choose their own username (#2680).

Additive. Adds ``user.username_chosen_at`` (null: not yet chosen) and
``user.username_change_count``, the ``held_username`` table (old names kept for 90
days), and a unique index on ``lower(username)``.

Every existing account keeps its username and starts as "not yet chosen", so each
person has one free choice. The only data change is a safeguard for the new index:
if two accounts already share a name ignoring case, the later one gets a short
suffix from its id (``name_1a2b3c4d``) so the index can be built; the original name is
recorded in ``username_rename`` and the downgrade restores it. The earliest
account keeps the name; the person can choose another on the account page.

Revision ID: usernamechoice20261204
Revises: appconnections20261204
"""

import sqlalchemy as sa

from alembic import op

revision = "usernamechoice20261204"
down_revision = "appconnections20261204"
branch_labels = None
depends_on = None

RECORD_SQL = """
INSERT INTO username_rename (user_id, original_username, renamed_to, created_at)
SELECT u.id, u.username,
       left(u.username, 240) || '_' || substr(replace(u.id::text, '-', ''), 1, 8),
       now() AT TIME ZONE 'UTC'
FROM "user" AS u
WHERE EXISTS (
    SELECT 1 FROM "user" AS earlier
    WHERE lower(earlier.username) = lower(u.username)
      AND (earlier.created_at, earlier.id) < (u.created_at, u.id)
)
"""
DEDUPE_SQL = """
UPDATE "user" AS u
SET username = left(u.username, 240) || '_' || substr(replace(u.id::text, '-', ''), 1, 8)
WHERE EXISTS (
    SELECT 1 FROM "user" AS earlier
    WHERE lower(earlier.username) = lower(u.username)
      AND (earlier.created_at, earlier.id) < (u.created_at, u.id)
)
"""
RESTORE_SQL = """
UPDATE "user" AS u SET username = r.original_username
FROM username_rename AS r
WHERE r.user_id = u.id AND u.username = r.renamed_to
"""


def upgrade() -> None:
    op.add_column("user", sa.Column("username_chosen_at", sa.DateTime(), nullable=True))
    op.add_column(
        "user",
        sa.Column(
            "username_change_count",
            sa.Integer(),
            server_default="0",
            nullable=False,
        ),
    )
    op.create_table(
        "username_rename",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("original_username", sa.String(length=255), nullable=False),
        sa.Column("renamed_to", sa.String(length=255), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["user.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id"),
    )
    # Records each original name, then renames only the later account of a
    # case-insensitive clash; see the docstring.
    op.execute(RECORD_SQL)  # migration-safety: no destructive ops
    op.execute(DEDUPE_SQL)  # migration-safety: no destructive ops
    op.create_index(
        # migration-safety: one index on the account table, built in the migration transaction.
        "uq_user_username_lower",
        "user",
        [sa.text("lower(username)")],
        unique=True,
    )
    op.create_table(
        "held_username",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("username_lower", sa.String(length=255), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("held_until", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["user.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "held_username_username_lower_idx",
        "held_username",
        ["username_lower"],
        unique=True,
    )
    op.create_index(
        "held_username_user_id_idx", "held_username", ["user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("held_username_user_id_idx", table_name="held_username")
    op.drop_index("held_username_username_lower_idx", table_name="held_username")
    op.drop_table("held_username")
    # migration-safety: drops only the index and columns this revision added.
    op.drop_index("uq_user_username_lower", table_name="user")
    # With the index gone, the original names of the accounts renamed on upgrade come
    # back (unless the person has changed it since); names people chose are kept.
    op.execute(RESTORE_SQL)  # migration-safety: no destructive ops
    op.drop_table("username_rename")
    op.drop_column("user", "username_change_count")
    op.drop_column("user", "username_chosen_at")
