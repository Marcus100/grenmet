"""One phone number: copy hr.user_profile.phone into user.contact_phone (#2732).

Revision ID: contactphone20261206
Revises: redactusernames20261206

The Account app saves a person's phone in ``user.contact_phone``; the GMS portal saved
its own copy in ``hr.user_profile.phone``. From this release a recognised Grenadian local
form typed on the HR profile is saved to ``contact_phone``; any other value is kept as
typed in ``user_profile.phone``, as before. This revision carries the numbers the portal
saved over to the account, where the account has none.

The rule, for every person with a non-blank ``hr.user_profile.phone``:

* ``user.contact_phone`` is blank (null or spaces): the profile phone is normalised and
  copied in. Nothing else changes on the row.
* ``user.contact_phone`` already has a number: it is kept. A number the person set in
  Account is never overwritten, even when the portal number differs (counted as
  ``differs_from_account``, for the owner to see).
* The profile phone cannot be normalised (no country code, or other text): nothing is
  copied and the legacy value stays in ``user_profile.phone`` for a manual fix
  (counted as ``not_valid``).

Normalisation is the same as ``src/utils/phone.py`` (the auth service's rule): spaces,
dots, dashes and brackets are removed, a leading ``00`` becomes ``+``, and the result
must be E.164 (``+`` then a country code that does not start with 0, 7 to 15 digits).
The rule is copied here on purpose: a migration must not change when app code changes.
``tests/hr/test_contact_phone_migration.py`` pins the copy to the app's rule.

The copy is idempotent: a copied number is no longer blank, so a second run finds no
candidates and changes nothing. Each update repeats the blank check in its ``WHERE``,
so a number saved between the read and the write is kept.

``user_profile.phone`` is NOT dropped here; a later contract step drops it, after the
counts below are checked on production. The HR code no longer writes it.

Counts are logged at INFO on ``alembic.runtime.migration`` as one line. To check them
before or after a release, run this on the database::

    SELECT
      count(*) FILTER (WHERE p.phone !~ '^\\s*$') AS profile_phones,
      count(*) FILTER (WHERE p.phone !~ '^\\s*$'
                        AND u.contact_phone !~ '^\\s*$') AS account_already_set,
      count(*) FILTER (WHERE p.phone !~ '^\\s*$'
                        AND (u.contact_phone IS NULL OR u.contact_phone ~ '^\\s*$'))
                                                     AS candidates
    FROM hr.user_profile AS p
    JOIN "user" AS u ON u.id = p.user_id;

``candidates`` less the ``not_valid`` ones (run the copy and read its log line) is what
was copied.

Downgrade is a no-op on purpose. Removing the copied numbers would not restore anything
the people typed, and the portal's legacy column is still there to read by hand.
"""

import logging
import re

import sqlalchemy as sa

from alembic import op

revision = "contactphone20261206"
down_revision = "redactusernames20261206"
branch_labels = None
depends_on = None

logger = logging.getLogger("alembic.runtime.migration")

# Mirrors src/utils/phone.py at this revision (PHONE_SEPARATORS and E164).
_SEPARATORS = re.compile(r"[\s().\-]")
_E164 = re.compile(r"^\+[1-9][0-9]{6,14}$")
# Blank in SQL too (``~ '^\s*$'``): null, or only whitespace.
_BLANK = re.compile(r"\s*")


def _normalise(raw: str) -> str | None:
    text = raw.strip()
    if not text:
        return None
    compact = _SEPARATORS.sub("", text)
    if compact.startswith("00"):
        compact = f"+{compact[2:]}"
    return compact if _E164.fullmatch(compact) else None


def copy_profile_phones(connection: sa.Connection) -> dict[str, int]:
    """Copy the portal numbers into blank account numbers; return the counts."""
    counts = {
        "profile_phones": 0,
        "kept_account_phone": 0,
        "differs_from_account": 0,
        "copied": 0,
        "not_valid": 0,
    }
    rows = connection.execute(
        sa.text(
            """
            SELECT u.id, u.contact_phone, p.phone
            FROM hr.user_profile AS p
            JOIN "user" AS u ON u.id = p.user_id
            WHERE p.phone !~ '^\\s*$'
            """
        )
    ).all()
    for user_id, account_phone, profile_phone in rows:
        counts["profile_phones"] += 1
        normalised = _normalise(profile_phone)
        if account_phone is not None and not _BLANK.fullmatch(account_phone):
            counts["kept_account_phone"] += 1
            if normalised is not None and normalised != account_phone:
                counts["differs_from_account"] += 1
            continue
        if normalised is None:
            counts["not_valid"] += 1
            continue
        result = connection.execute(
            sa.text(
                """
                UPDATE "user"
                SET contact_phone = :phone
                WHERE id = :id
                  AND (contact_phone IS NULL OR contact_phone ~ '^\\s*$')
                """
            ),
            {"phone": normalised, "id": user_id},
        )
        counts["copied"] += result.rowcount
    return counts


# Reviewed: copy_profile_phones only SELECTs, and its one write is UPDATE "user" SET
# contact_phone for a blank number. Nothing is dropped, renamed, retyped or made NOT NULL.
# The safety check cannot read inside the helper, so the call is waived by hand.
def upgrade() -> None:
    counts = copy_profile_phones(op.get_bind())  # migration-safety: no destructive ops
    logger.info("contactphone20261206 counts: %s", counts)


def downgrade() -> None:
    # Intentionally a no-op: see the module docstring.
    pass
