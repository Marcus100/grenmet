"""No username or held name starts or ends with whitespace (#2693).

A name from before the username rules (#2680) could carry outer whitespace
(``"alice "``). A candidate is trimmed before it is compared, the stored name was
not, so someone else could choose the look-alike ``alice``. This revision trims the
stored names and makes the database refuse an untrimmed one.

"Whitespace" is what Python's ``str.strip()`` removes (``usernames.normalise``), not
only the space character: ``WHITESPACE`` lists every such character.

What happens to each kind of row, in one transaction, with both tables locked:

* ``user.username`` with outer whitespace: trimmed. Nothing else on the row changes.
* A clash: if two or more accounts have the same name once trimmed and lower-cased,
  the earliest account (``created_at``, then ``id``) keeps the trimmed name. Each
  other one gets the #2680 suffix from its own id (``alice_1a2b3c4d``) and
  ``username_chosen_at`` goes back to null, so the person has a free choice on the
  account page. This can rename an account whose name had no whitespace, when an
  older account's trimmed name equals it.
* A name that is only whitespace becomes ``member_1a2b3c4d`` (the sign-up fallback
  form), also "not yet chosen".
* Every changed account gets a ``username_rename`` row (original name, new name), as
  #2680 wrote for its case clashes. An account that #2680 already renamed keeps its
  first original name and gets the new ``renamed_to``.
* An anonymised placeholder (``deleted-...``, by the application's own test: trimmed,
  lower-cased, starts with the prefix) is never read into the clash rule and never
  written. Account deletion writes placeholders without whitespace. If a
  placeholder-form name with outer whitespace exists, the validation at the end fails
  and the whole revision rolls back: ``COUNT`` shows that number before a release.
* ``held_username.username_lower`` with outer whitespace: trimmed. If two held rows
  become the same name, the one held longest (``held_until``, then the earliest
  ``created_at``, then ``id``) stays and the other is deleted: the name stays
  unavailable for the longer of the two periods.
* ``deleted_username_hold`` is not touched: its hashes are of trimmed names already.

Then a CHECK on each table (``username = btrim(username, <whitespace>)``).

Internal whitespace is not rewritten: such a name is not well formed and counts as
not yet chosen.

Downgrade removes the two constraints only. It does not put the whitespace back: the
names stay trimmed, the suffixed accounts keep their suffix and the ``username_rename``
rows stay (the #2680 downgrade restores original names from that table).

Revision ID: trimusernames20261205
Revises: deletednamehold20261205
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import insert

from alembic import op

revision = "trimusernames20261205"
down_revision = "deletednamehold20261205"
branch_labels = None
depends_on = None

#: Every character ``str.strip()`` removes, as one PostgreSQL string. ``btrim(x)``
#: alone removes U+0020 only. ``tests/auth/test_trim_usernames_migration.py`` compares
#: this with Python and with ``src.auth.models.USERNAME_WHITESPACE``.
WHITESPACE = (
    r"E'\t\n\x0B\f\r\x1C\x1D\x1E\x1F \u0085\u00A0\u1680"
    r"\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A"
    r"\u2028\u2029\u202F\u205F\u3000'"
)
USER_CHECK = "user_ck_user_username_trimmed_check"
HELD_CHECK = "held_username_ck_held_username_trimmed_check"

SPACES = sa.literal_column(WHITESPACE, type_=sa.Text)
ACCOUNT = sa.table(
    "user",
    sa.column("id", sa.Uuid),
    sa.column("username", sa.Text),
    sa.column("username_chosen_at", sa.DateTime),
    sa.column("created_at", sa.DateTime),
)
HELD = sa.table(
    "held_username",
    sa.column("id", sa.Uuid),
    sa.column("username_lower", sa.Text),
    sa.column("held_until", sa.DateTime),
    sa.column("created_at", sa.DateTime),
)
RENAME = sa.table(
    "username_rename",
    sa.column("user_id", sa.Uuid),
    sa.column("original_username", sa.Text),
    sa.column("renamed_to", sa.Text),
    sa.column("created_at", sa.DateTime),
)

TRIMMED = sa.func.btrim(ACCOUNT.c.username, SPACES, type_=sa.Text)
HELD_TRIMMED = sa.func.btrim(HELD.c.username_lower, SPACES, type_=sa.Text)
#: ``placeholders.is_placeholder_username``: trimmed, lower-cased, starts ``deleted-``.
PLACEHOLDER = sa.func.starts_with(sa.func.lower(TRIMMED), "deleted-", type_=sa.Boolean)

RANKED = (
    sa.select(
        ACCOUNT.c.id,
        ACCOUNT.c.username,
        TRIMMED.label("trimmed"),
        sa.func.substr(
            sa.func.replace(sa.cast(ACCOUNT.c.id, sa.Text), "-", ""),
            1,
            8,
            type_=sa.Text,
        ).label("suffix"),
        sa.func.row_number()
        .over(
            partition_by=sa.func.lower(TRIMMED),
            order_by=[ACCOUNT.c.created_at, ACCOUNT.c.id],
        )
        .label("place"),
    )
    .where(sa.not_(PLACEHOLDER))
    .subquery("ranked")
)
#: The new name of every account that is not a placeholder. ``renamed`` marks the
#: accounts that get a suffix: the later ones of a clash and whitespace-only names.
PLAN = sa.select(
    RANKED.c.id,
    RANKED.c.username,
    sa.case(
        (RANKED.c.trimmed == "", sa.literal("member_", sa.Text) + RANKED.c.suffix),
        (
            RANKED.c.place > 1,
            sa.func.left(RANKED.c.trimmed, 240, type_=sa.Text) + "_" + RANKED.c.suffix,
        ),
        else_=RANKED.c.trimmed,
    ).label("new_name"),
    sa.or_(RANKED.c.trimmed == "", RANKED.c.place > 1).label("renamed"),
).subquery("plan")
#: Held rows in the order they are kept when two become the same name.
HELD_RANKED = sa.select(
    HELD.c.id,
    sa.func.row_number()
    .over(
        partition_by=HELD_TRIMMED,
        order_by=[HELD.c.held_until.desc(), HELD.c.created_at, HELD.c.id],
    )
    .label("place"),
).subquery("held_ranked")

#: Read-only. Run it on staging and production before the release: it returns five
#: numbers and no names. ``placeholders_with_outer_whitespace`` must be 0. The pull
#: request carries it as plain SQL (compiled with literal values by the test).
COUNT = sa.select(
    sa.select(sa.func.count())
    .select_from(PLAN)
    .where(PLAN.c.new_name != PLAN.c.username, sa.not_(PLAN.c.renamed))
    .scalar_subquery()
    .label("accounts_trimmed"),
    sa.select(sa.func.count())
    .select_from(PLAN)
    .where(PLAN.c.renamed)
    .scalar_subquery()
    .label("accounts_given_a_suffix"),
    sa.select(sa.func.count())
    .select_from(ACCOUNT)
    .where(ACCOUNT.c.username != TRIMMED, PLACEHOLDER)
    .scalar_subquery()
    .label("placeholders_with_outer_whitespace"),
    sa.select(sa.func.count())
    .select_from(HELD)
    .where(HELD.c.username_lower != HELD_TRIMMED)
    .scalar_subquery()
    .label("held_names_with_outer_whitespace"),
    sa.select(sa.func.count())
    .select_from(HELD_RANKED)
    .where(HELD_RANKED.c.place > 1)
    .scalar_subquery()
    .label("held_names_removed_as_duplicates"),
)


def upgrade() -> None:
    # The plan is read and then written, and a constraint follows: nobody may write a
    # name in between. Both tables are small. The application locks the account row
    # before it writes a held name, the same order as here.
    op.execute(
        # migration-safety: two small tables, held for a few statements; adding the constraints needs this lock anyway.
        'LOCK TABLE "user", held_username IN ACCESS EXCLUSIVE MODE'
    )
    changed = sa.select(
        PLAN.c.id,
        PLAN.c.username,
        PLAN.c.new_name,
        sa.func.timezone("UTC", sa.func.now()),
    ).where(PLAN.c.new_name != PLAN.c.username)
    rows = insert(RENAME).from_select(
        ["user_id", "original_username", "renamed_to", "created_at"], changed
    )
    # An account #2680 renamed keeps its first original name.
    record = rows.on_conflict_do_update(
        index_elements=["user_id"], set_={"renamed_to": rows.excluded.renamed_to}
    )
    op.execute(record)
    # The suffixed accounts first: a clash's keeper cannot take the trimmed name
    # while a later account still has it (the unique index on lower(username)).
    op.execute(
        sa.update(ACCOUNT)
        .values(username=PLAN.c.new_name, username_chosen_at=None)
        .where(ACCOUNT.c.id == PLAN.c.id, PLAN.c.renamed)
    )
    op.execute(
        sa.update(ACCOUNT)
        .values(username=TRIMMED)
        .where(ACCOUNT.c.username != TRIMMED, sa.not_(PLACEHOLDER))
    )
    op.execute(
        sa.delete(HELD).where(
            HELD.c.id.in_(sa.select(HELD_RANKED.c.id).where(HELD_RANKED.c.place > 1))
        )
    )
    op.execute(
        sa.update(HELD)
        .values(username_lower=HELD_TRIMMED)
        .where(HELD.c.username_lower != HELD_TRIMMED)
    )
    # Added NOT VALID, then validated: the scan reads two small tables this
    # transaction already holds, and a row it refuses rolls everything back.
    op.create_check_constraint(
        op.f(USER_CHECK),
        "user",
        "username = btrim(username, " + WHITESPACE + ")",
        postgresql_not_valid=True,
    )
    op.execute('ALTER TABLE "user" VALIDATE CONSTRAINT ' + USER_CHECK)
    op.create_check_constraint(
        op.f(HELD_CHECK),
        "held_username",
        "username_lower = btrim(username_lower, " + WHITESPACE + ")",
        postgresql_not_valid=True,
    )
    op.execute("ALTER TABLE held_username VALIDATE CONSTRAINT " + HELD_CHECK)


def downgrade() -> None:
    # The constraints only. The trimmed names, the suffixes and the username_rename
    # rows stay: whitespace is not put back.
    op.drop_constraint(op.f(HELD_CHECK), "held_username", type_="check")
    op.drop_constraint(op.f(USER_CHECK), "user", type_="check")
