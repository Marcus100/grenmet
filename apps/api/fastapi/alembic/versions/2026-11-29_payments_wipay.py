"""Payments: WiPay per business and the Bookings payment link (ADR-0027 amendment, 21 Nov 2026).

Additive, with a downgrade:

- ``payments.intent.provider`` and ``payments.ledger_entry.provider`` also allow
  ``wipay``. The checks are dropped and re-added under the same names in one
  transaction: each DROP and ADD takes ACCESS EXCLUSIVE, held until commit, so reads and
  writes on those two tables wait while it runs (short, because the tables are small;
  ``lock_timeout`` 5 s makes a blocked run fail rather than queue).
- ``payments.intent.provider_environment`` (nullable; ``sandbox`` or ``live``).
- ``payments.merchant_account``: one online-payment account per business and provider,
  with one encrypted credentials blob, the business's enable switch, the sandbox proof
  and the owner's live approval. No credential is stored in a plain column.
- ``bookings.profile.deposit_payment_link`` (nullable; https, validated in the API):
  the business's own payment link, used when no online provider is ready.

Downgrade refuses, before any DDL, while WiPay payments, WiPay ledger entries, WiPay
merchant accounts or booking payment links exist (``_refuse_while_wipay_data_exists``):
a rollback keeps recorded work, and the refusal names what it found. With none of that
data it removes the new objects and restores the narrower provider checks.

The provider checks are the only drop in this file. It widens the list the expand
``payments20261020`` created (no row is removed, and the previous release never writes
``wipay``), so it is declared as the contract step for that expand, dated after it.

Revision ID: paymentswipay20261121
Revises: commerce20261123
"""

import sqlalchemy as sa

from alembic import op

revision = "paymentswipay20261121"
down_revision = "commerce20261123"
branch_labels = None
depends_on = None
CONTRACT = {"expand_revision": "payments20261020", "contract_after": "2026-11-21"}

PROVIDERS_BEFORE = "'manual', 'stripe'"
PROVIDERS_AFTER = "'manual', 'stripe', 'wipay'"
PROVIDER_CHECKS = (
    ("intent", "intent_provider_check"),
    ("ledger_entry", "ledger_entry_provider_check"),
)


def _add_provider_check(table: str, name: str, providers: str) -> None:
    """Add the provider check NOT VALID: new rows are checked at once, and the existing
    rows are checked by ``_validate_provider_checks`` later in the same transaction.
    NOT VALID does not shorten the lock: the DROP and ADD above take ACCESS EXCLUSIVE on
    each table, held until this transaction commits, so reads and writes wait for it.
    The lock is short only because the tables are small (``lock_timeout`` above)."""
    op.execute(
        f"ALTER TABLE payments.{table} ADD CONSTRAINT {name} "
        f"CHECK (provider IN ({providers})) NOT VALID"
    )


def _validate_provider_checks() -> None:
    """Check the existing rows against the wider provider list. VALIDATE CONSTRAINT itself
    takes only a share-update-exclusive lock, but it runs inside the same transaction as
    the ACCESS EXCLUSIVE lock taken by the DROP and ADD, so that stronger lock is still
    held here until commit. It is kept in this transaction on purpose (no autocommit
    block): a failure rolls back the whole change, the drop included."""
    for table, name in PROVIDER_CHECKS:
        op.execute(f"ALTER TABLE payments.{table} VALIDATE CONSTRAINT {name}")


def _refuse_while_wipay_data_exists() -> None:
    """Refuse a rollback that would drop or narrow WiPay data (#1671 item 4).

    Rollback keeps recorded work (docs/releases/v1.16.0.md): a downgrade never deletes a
    payment, a ledger entry, a merchant account or a booking's payment link. The counts
    are read before any DDL, so a refusal changes nothing and names what it found."""
    bind = op.get_bind()
    found = {
        "WiPay payments": bind.execute(
            sa.text("SELECT count(*) FROM payments.intent WHERE provider = 'wipay'")
        ).scalar_one(),
        "WiPay ledger entries": bind.execute(
            sa.text(
                "SELECT count(*) FROM payments.ledger_entry WHERE provider = 'wipay'"
            )
        ).scalar_one(),
        "WiPay merchant accounts": bind.execute(
            sa.text("SELECT count(*) FROM payments.merchant_account")
        ).scalar_one(),
        "booking payment links": bind.execute(
            sa.text(
                "SELECT count(*) FROM bookings.profile WHERE deposit_payment_link IS NOT NULL"
            )
        ).scalar_one(),
    }
    present = [f"{label} {count}" for label, count in found.items() if count]
    if present:
        raise RuntimeError(
            "Downgrade refused, nothing was changed. Found: "
            + "; ".join(present)
            + ". Reconcile or archive this data before rolling back the WiPay migrations."
        )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    for table, name in PROVIDER_CHECKS:
        op.drop_constraint(op.f(name), table, schema="payments", type_="check")
        _add_provider_check(table, name, PROVIDERS_AFTER)

    op.add_column(
        "intent",
        sa.Column("provider_environment", sa.String(length=10), nullable=True),
        schema="payments",
    )
    op.create_check_constraint(
        op.f("intent_provider_environment_check"),
        "intent",
        "provider_environment IS NULL OR provider_environment IN ('sandbox', 'live')",
        schema="payments",
    )

    op.create_table(
        "merchant_account",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.String(length=100), nullable=False),
        sa.Column("provider", sa.String(length=20), nullable=False),
        sa.Column("environment", sa.String(length=10), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("credentials_encrypted", sa.Text(), nullable=False),
        sa.Column("sandbox_verified_at", sa.DateTime(), nullable=True),
        sa.Column("live_approved_at", sa.DateTime(), nullable=True),
        sa.Column("live_approved_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "provider IN ('wipay')", name=op.f("merchant_account_provider_check")
        ),
        sa.CheckConstraint(
            "environment IN ('sandbox', 'live')",
            name=op.f("merchant_account_environment_check"),
        ),
        sa.ForeignKeyConstraint(
            ["live_approved_by_user_id"],
            ["user.id"],
            name=op.f("merchant_account_live_approved_by_user_id_fkey"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id"],
            ["org.organisation.id"],
            name=op.f("merchant_account_organisation_id_fkey"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("merchant_account_pkey")),
        sa.UniqueConstraint(
            "organisation_id", "provider", name="merchant_account_org_provider"
        ),
        schema="payments",
    )
    op.create_index(
        op.f("payments_merchant_account_organisation_id_idx"),
        "merchant_account",
        ["organisation_id"],
        unique=False,
        schema="payments",
    )

    op.add_column(
        "profile",
        sa.Column("deposit_payment_link", sa.String(length=2000), nullable=True),
        schema="bookings",
    )
    _validate_provider_checks()


def downgrade() -> None:
    _refuse_while_wipay_data_exists()
    op.drop_column("profile", "deposit_payment_link", schema="bookings")
    op.drop_index(
        op.f("payments_merchant_account_organisation_id_idx"),
        table_name="merchant_account",
        schema="payments",
    )
    op.drop_table("merchant_account", schema="payments")
    op.drop_constraint(
        op.f("intent_provider_environment_check"),
        "intent",
        schema="payments",
        type_="check",
    )
    op.drop_column("intent", "provider_environment", schema="payments")
    for table, name in PROVIDER_CHECKS:
        op.drop_constraint(op.f(name), table, schema="payments", type_="check")
        _add_provider_check(table, name, PROVIDERS_BEFORE)
    _validate_provider_checks()
