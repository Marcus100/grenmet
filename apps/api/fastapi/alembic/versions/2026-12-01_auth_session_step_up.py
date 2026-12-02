"""Auth sessions: when an admin session last stepped up (ADR-0070 step 2).

Additive, one nullable column on ``session``:

- ``session.step_up_verified_at``: set by ``POST /auth/sessions/me/step-up`` when the
  person re-enters a current authenticator code. High-impact admin actions refuse a
  session whose stamp is missing or older than ``AUTH_STEP_UP_MAX_AGE_MINUTES``.
  Existing rows stay NULL, so they must step up before their next protected action.

A nullable column with no default is a catalogue-only change in PostgreSQL, so nothing
is rewritten. The ``ALTER`` runs under a 5 s lock timeout and skips an existing column,
so a failed deploy can run again. The previous release ignores the column.

The downgrade drops the column. Protected routes then no longer exist in the old code,
so nothing else changes.

Revision ID: authsessionstepup20261201
Revises: contactlastaccount20261202
"""

from alembic import op

revision = "authsessionstepup20261201"
down_revision = "contactlastaccount20261202"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(
        'ALTER TABLE "session" '
        "ADD COLUMN IF NOT EXISTS step_up_verified_at timestamp with time zone NULL"
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute('ALTER TABLE "session" DROP COLUMN IF EXISTS step_up_verified_at')
