"""Events organiser public contact and social links (issue #1623).

Additive, all nullable, no backfill (an organiser shows no links until it sets
them in Settings):

- ``events.organisers.website_url``: an https address.
- ``public_email`` and ``public_phone`` (E.164): how buyers reach the organiser;
  the ticket emails show them under "Contact the organiser".
- ``whatsapp`` (digits with the country code, for ``wa.me``), ``instagram``,
  ``facebook`` and ``tiktok`` (handles without "@").

The checks match what the API stores. The downgrade drops the new columns and
checks only; nothing else is touched.

Revision ID: eventsorglinks20261130
Revises: paymentswipaypin20261129
"""

import sqlalchemy as sa

from alembic import op

revision = "eventsorglinks20261130"
down_revision = "paymentswipaypin20261129"
branch_labels = None
depends_on = None

COLUMNS = (
    "website_url",
    "public_email",
    "public_phone",
    "whatsapp",
    "instagram",
    "facebook",
    "tiktok",
)
#: Final names (``op.f``): the metadata convention would add the table prefix again.
CHECKS = {
    "organisers_website_url_check": "website_url IS NULL OR website_url LIKE 'https://%'",
    "organisers_public_phone_check": (
        r"public_phone IS NULL OR public_phone ~ '^\+[1-9][0-9]{6,14}$'"
    ),
    "organisers_whatsapp_check": "whatsapp IS NULL OR whatsapp ~ '^[1-9][0-9]{6,14}$'",
}


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    for column in COLUMNS:
        op.add_column(
            "organisers", sa.Column(column, sa.Text(), nullable=True), schema="events"
        )
    for name, condition in CHECKS.items():
        op.create_check_constraint(op.f(name), "organisers", condition, schema="events")


def downgrade() -> None:
    for name in CHECKS:
        op.drop_constraint(op.f(name), "organisers", schema="events", type_="check")
    for column in reversed(COLUMNS):
        op.drop_column("organisers", column, schema="events")
