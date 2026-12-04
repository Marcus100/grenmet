"""Connected-app records, backfilled from existing default-role links (ADR-0072, #2539).

Additive only. Adds ``app_connection``: one row each time a person connects a
self-service app (Join, first sign-in, the account app), with ``removed_at`` set
when they leave. One open row per person and app is enforced by a partial unique
index. Access is unchanged: the ``app.<key>.access`` role link still decides it.

The backfill writes one row (``source = backfill``) for every existing default-role
link of a self-service app. ``connected_at`` is the migration time, because the role
link has no date. Staff and non-self-service links (printix, shopkeeper, cms) get no
row. ``SELF_SERVICE_ROLES`` is a frozen copy of the registry; a test keeps it equal.

Revision ID: appconnections20261204
Revises: commerceunits20261203
"""

import sqlalchemy as sa

from alembic import op

revision = "appconnections20261204"
down_revision = "commerceunits20261203"
branch_labels = None
depends_on = None

# (app key, default role) for every self-service app on the registry at this revision.
SELF_SERVICE_ROLES = (
    ("events", "events-member"),
    ("weather", "weather-member"),
    ("mbia", "mbia-member"),
    ("signal", "signal-member"),
    ("docs", "docs-member"),
    ("gmsdash", "gmsdash-member"),
    ("bookings", "bookings-member"),
    ("account", "account-member"),
)

BACKFILL_SQL = """
INSERT INTO app_connection (id, user_id, app_key, connected_at, removed_at, source)
SELECT gen_random_uuid(), ur.user_id, m.app_key, now() AT TIME ZONE 'UTC', NULL, 'backfill'
FROM user_role AS ur
JOIN role AS r ON r.id = ur.role_id
JOIN (VALUES
    ('events', 'events-member'),
    ('weather', 'weather-member'),
    ('mbia', 'mbia-member'),
    ('signal', 'signal-member'),
    ('docs', 'docs-member'),
    ('gmsdash', 'gmsdash-member'),
    ('bookings', 'bookings-member'),
    ('account', 'account-member')
) AS m(app_key, role_name) ON m.role_name = r.name
"""


def upgrade() -> None:
    op.create_table(
        "app_connection",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("app_key", sa.String(length=64), nullable=False),
        sa.Column("connected_at", sa.DateTime(), nullable=False),
        sa.Column("removed_at", sa.DateTime(), nullable=True),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.CheckConstraint(
            "source IN ('sign_in', 'store', 'invite', 'account', 'backfill')",
            name=op.f("app_connection_ck_app_connection_source_check"),
        ),
        sa.ForeignKeyConstraint(["user_id"], ["user.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "uq_app_connection_open",
        "app_connection",
        ["user_id", "app_key"],
        unique=True,
        postgresql_where=sa.text("removed_at IS NULL"),
    )
    # Reads the frozen constant above; inserts only, no existing row is changed.
    op.execute(BACKFILL_SQL)  # migration-safety: no destructive ops


def downgrade() -> None:
    op.drop_index("uq_app_connection_open", table_name="app_connection")
    op.drop_table("app_connection")
