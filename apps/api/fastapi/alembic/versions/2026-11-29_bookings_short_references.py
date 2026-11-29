"""Bookings: short booking references, such as BBB-1001 (issue #1952, slice 1).

Additive, then a backfill:

- ``bookings.profile.reference_prefix`` (nullable, 3): the business's prefix, set on
  its first booking (see ``src/bookings/references.py``).
- ``bookings.profile.reference_next`` (integer, server default 1001): the next number.
- ``bookings.booking.reference`` (nullable, 20): the reference, e.g. ``BBB-1001``.
- ``ix_booking_org_reference``: unique on (organisation_id, reference), built
  ``CONCURRENTLY``. Nulls do not clash, so rows not yet backfilled are fine.
- Backfill: existing bookings get numbers in creation order, per business, starting
  at that business's ``reference_next``. It runs in batches of businesses, locks each
  profile row while it works, and touches only rows whose reference is null, so
  re-running it changes nothing. It runs in this migration's transaction. That is
  fine for the current data; for a much larger table, move it to an ARQ job first.
  A booking whose business has no profile stays null (bookings always have one).

The previous release ignores the new columns, so bookings it creates during a rolling
deploy have a null reference. Nothing depends on the reference yet.

The downgrade drops the index and the three columns. Their data is lost with them,
which is why the reference is never the only record of anything.

Revision ID: bookingshortrefs20261129
Revises: uploadrefindexes20261129
"""

import re

import sqlalchemy as sa

from alembic import op

revision = "bookingshortrefs20261129"
down_revision = "uploadrefindexes20261129"
branch_labels = None
depends_on = None

_SCHEMA = "bookings"
_FIRST_NUMBER = 1001
_FALLBACK_PREFIX = "BKG"
_BATCH = 200
_LETTERS = re.compile(r"[^a-z]")


def _prefix_for_slug(slug: str) -> str:
    """Copy of ``src/bookings/references.py::prefix_for_slug``. Kept here on purpose:
    an old migration must not change its result when the app's rule is edited."""
    parts = [_LETTERS.sub("", part) for part in slug.lower().split("-")]
    parts = [part for part in parts if part]
    if not parts:
        return _FALLBACK_PREFIX
    initials = "".join(part[0] for part in parts[:3])
    letters = (initials + "".join(parts))[:3]
    return letters.upper().ljust(3, "X")


def _backfill_organisation(bind: sa.Connection, organisation_id: str) -> None:
    profile = (
        bind.execute(
            sa.text(
                "SELECT id, public_slug, reference_prefix, reference_next "
                "FROM bookings.profile WHERE organisation_id = :org FOR UPDATE"
            ),
            {"org": organisation_id},
        )
        .mappings()
        .one()
    )
    prefix = profile["reference_prefix"] or _prefix_for_slug(profile["public_slug"])
    start = profile["reference_next"]
    updated = bind.execute(
        sa.text(
            "WITH numbered AS ("
            "  SELECT id, ROW_NUMBER() OVER (ORDER BY created_at, id) AS n"
            "  FROM bookings.booking"
            "  WHERE organisation_id = :org AND reference IS NULL"
            ") "
            "UPDATE bookings.booking AS b"
            "  SET reference = :prefix || '-' || ((:start + numbered.n - 1)::text)"
            "  FROM numbered WHERE b.id = numbered.id"
        ),
        {"org": organisation_id, "prefix": prefix, "start": start},
    ).rowcount
    bind.execute(
        sa.text(
            "UPDATE bookings.profile SET reference_prefix = :prefix,"
            " reference_next = :next WHERE id = :id"
        ),
        {"prefix": prefix, "next": start + updated, "id": profile["id"]},
    )


def _backfill() -> None:
    bind = op.get_bind()
    while True:
        organisations = (
            bind.execute(
                sa.text(
                    "SELECT DISTINCT b.organisation_id FROM bookings.booking b "
                    "JOIN bookings.profile p ON p.organisation_id = b.organisation_id "
                    "WHERE b.reference IS NULL ORDER BY b.organisation_id LIMIT :batch"
                ),
                {"batch": _BATCH},
            )
            .scalars()
            .all()
        )
        if not organisations:
            return
        for organisation_id in organisations:
            _backfill_organisation(bind, organisation_id)


def upgrade() -> None:
    op.add_column(
        "profile",
        sa.Column("reference_prefix", sa.String(length=3), nullable=True),
        schema=_SCHEMA,
    )
    op.add_column(
        "profile",
        sa.Column(
            "reference_next",
            sa.Integer(),
            nullable=False,
            server_default=sa.text(str(_FIRST_NUMBER)),
        ),
        schema=_SCHEMA,
    )
    op.add_column(
        "booking",
        sa.Column("reference", sa.String(length=20), nullable=True),
        schema=_SCHEMA,
    )
    with op.get_context().autocommit_block():
        op.create_index(
            "ix_booking_org_reference",
            "booking",
            ["organisation_id", "reference"],
            unique=True,
            schema=_SCHEMA,
            postgresql_concurrently=True,
            if_not_exists=True,
        )
    _backfill()  # migration-safety: no destructive ops (reviewed: UPDATE only)


def downgrade() -> None:
    op.drop_index(
        "ix_booking_org_reference",
        table_name="booking",
        schema=_SCHEMA,
        if_exists=True,
    )
    op.drop_column("booking", "reference", schema=_SCHEMA)
    op.drop_column("profile", "reference_next", schema=_SCHEMA)
    op.drop_column("profile", "reference_prefix", schema=_SCHEMA)
