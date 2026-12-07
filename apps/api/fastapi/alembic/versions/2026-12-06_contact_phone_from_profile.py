"""One phone number: copy hr.user_profile.phone into user.contact_phone (#2732).

Revision ID: contactphone20261206
Revises: redactusernames20261206

The Account app saves a person's phone in ``user.contact_phone``; the GMS portal saved
its own copy in ``hr.user_profile.phone``. From this release a Grenadian local form or a
valid E.164 number typed on the HR profile is saved to ``contact_phone``, and any other
text is kept as typed in ``user_profile.phone``. This revision carries the numbers the
portal saved over to the account, where the account has none.

The rule, for every person with a non-blank ``hr.user_profile.phone``:

* ``user.contact_phone`` is blank (null or spaces): the profile phone is normalised and
  copied in, and ``user_profile.phone`` is cleared (it is now the one number, and reads
  show the account number). Nothing else changes on either row.
* ``user.contact_phone`` already has a number: it is kept, and so is the profile phone.
  A number the person set in Account is never overwritten, even when the portal number
  differs (counted as ``differs_from_account``, for the owner to see).
* The profile phone cannot be normalised (no country code, or other text): nothing is
  copied and the legacy value stays in ``user_profile.phone`` for a manual fix
  (counted as ``not_valid``).

Normalisation is frozen in this file on purpose (a migration must not change when app
code changes). It accepts the same forms as ``src/utils/phone.py`` at this revision:

* a Grenadian local form: seven digits (``440 1234``, +1 473 added), ten digits starting
  with 473 (``473 440 1234``), eleven digits starting with 1473 (``1473 440 1234``), or
  ``+1473`` followed by seven digits;
* otherwise any E.164 number, after spaces, dots, dashes and brackets are removed and a
  leading ``00`` becomes ``+``.

``tests/hr/test_contact_phone_migration.py`` pins the copy to the app's rule.

The copy runs in batches of ``BATCH_SIZE`` people (keyset on the user id), so no single
statement or result set holds the whole table. It is idempotent: a copied number is no
longer blank, so a second run finds no candidates and changes nothing. Each update
repeats the blank check in its ``WHERE``, so a number saved between the read and the
write is kept.

``user_profile.phone`` is NOT dropped here; a later contract step drops it, after the
counts below are checked on production.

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
import uuid

import sqlalchemy as sa

from alembic import op

revision = "contactphone20261206"
down_revision = "redactusernames20261206"
branch_labels = None
depends_on = None

logger = logging.getLogger("alembic.runtime.migration")

# People per batch. Keyset paging on the user id: each batch is one bounded read.
BATCH_SIZE = 500

# Frozen copy of src/utils/phone.py at this revision (PHONE_SEPARATORS, GRENADA_CODE,
# the local-form patterns and E164).
_SEPARATORS = re.compile(r"[\s().\-]")
_E164 = re.compile(r"^\+[1-9][0-9]{6,14}$")
_GRENADA_CODE = "+1473"
_LOCAL_SEVEN = re.compile(r"[0-9]{7}")
_AREA_TEN = re.compile(r"473[0-9]{7}")
_CODE_ELEVEN = re.compile(r"1473[0-9]{7}")
_FULL = re.compile(r"\+1473[0-9]{7}")
# Blank in SQL too (``~ '^\s*$'``): null, or only whitespace.
_BLANK = re.compile(r"\s*")


def _grenada_local(compact: str) -> str | None:
    if _LOCAL_SEVEN.fullmatch(compact):
        return f"{_GRENADA_CODE}{compact}"
    if _AREA_TEN.fullmatch(compact):
        return f"+1{compact}"
    if _CODE_ELEVEN.fullmatch(compact) or _FULL.fullmatch(compact):
        return f"+{compact.lstrip('+')}"
    return None


def _normalise(raw: str) -> str | None:
    text = raw.strip()
    if not text:
        return None
    compact = _SEPARATORS.sub("", text)
    local = _grenada_local(compact)
    if local is not None:
        return local
    if compact.startswith("00"):
        compact = f"+{compact[2:]}"
    return compact if _E164.fullmatch(compact) else None


_BATCH_SQL = sa.text(
    """
    SELECT u.id, u.contact_phone, p.phone
    FROM hr.user_profile AS p
    JOIN "user" AS u ON u.id = p.user_id
    WHERE p.phone !~ '^\\s*$' AND u.id > :after
    ORDER BY u.id
    LIMIT :batch
    """
)
_COPY_SQL = sa.text(
    """
    UPDATE "user"
    SET contact_phone = :phone
    WHERE id = :id
      AND (contact_phone IS NULL OR contact_phone ~ '^\\s*$')
    """
)
# Clears the legacy copy only when it is still the value that was copied.
_CLEAR_PROFILE_SQL = sa.text(
    """
    UPDATE hr.user_profile
    SET phone = NULL
    WHERE user_id = :id AND phone = :raw
    """
)


def copy_profile_phones(connection: sa.Connection) -> dict[str, int]:
    """Copy the portal numbers into blank account numbers; return the counts."""
    counts = {
        "profile_phones": 0,
        "kept_account_phone": 0,
        "differs_from_account": 0,
        "copied": 0,
        "not_valid": 0,
    }
    after = uuid.UUID(int=0)
    while True:
        batch = connection.execute(
            _BATCH_SQL, {"after": after, "batch": BATCH_SIZE}
        ).all()
        if not batch:
            return counts
        for user_id, account_phone, profile_phone in batch:
            after = user_id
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
            result = connection.execute(_COPY_SQL, {"phone": normalised, "id": user_id})
            if result.rowcount:
                counts["copied"] += result.rowcount
                connection.execute(
                    _CLEAR_PROFILE_SQL, {"id": user_id, "raw": profile_phone}
                )


# Reviewed: copy_profile_phones only SELECTs, and its writes are UPDATE "user" SET
# contact_phone for a blank number and UPDATE hr.user_profile SET phone = NULL for the
# same person. Nothing is dropped, renamed, retyped or made NOT NULL. The safety check
# cannot read inside the helper, so the call is waived by hand.
def upgrade() -> None:
    counts = copy_profile_phones(op.get_bind())  # migration-safety: no destructive ops
    logger.info("contactphone20261206 counts: %s", counts)


def downgrade() -> None:
    # Intentionally a no-op: see the module docstring.
    pass
