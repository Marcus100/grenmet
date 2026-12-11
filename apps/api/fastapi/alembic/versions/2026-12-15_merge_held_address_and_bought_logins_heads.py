"""Merge the held address and the bought logins migrations.

#3668 (released studio addresses) and #3670 (bought logins) each added a migration
after the same parent and landed on dev together, so the chain had two heads. They
touch unrelated tables. This revision joins them; it changes no schema. If dev
adds its own merge first, drop this one and re-parent.

Revision ID: mergeheldaddresslogins20261215
Revises: bookingsheldaddress20261211, billingboughtlogins20261215
"""

revision = "mergeheldaddresslogins20261215"
down_revision = ("bookingsheldaddress20261211", "billingboughtlogins20261215")
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Nothing to change: this revision only joins the two branches."""


def downgrade() -> None:
    """Nothing to undo: this revision only joins the two branches."""
