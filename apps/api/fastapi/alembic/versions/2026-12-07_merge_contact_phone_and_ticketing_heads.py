"""Merge the contact phone and the ticketing key migrations.

#2784 (one phone number) and #2860 (printix to ticketing) each added a migration
after a different parent and landed on dev the same day, so the chain had two
heads. They touch unrelated tables. This revision joins them; it changes no
schema.

Revision ID: mergephoneticketing20261207
Revises: contactphone20261206, ticketingkeys20261206
"""

revision = "mergephoneticketing20261207"
down_revision = ("contactphone20261206", "ticketingkeys20261206")
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Nothing to change: this revision only joins the two branches."""


def downgrade() -> None:
    """Nothing to undo: this revision only joins the two branches."""
