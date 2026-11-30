"""The external calendar migration sets a lock timeout before it touches tables.

Its foreign keys take a lock on ``bookings.provider``; the migration must fail fast
rather than queue behind live traffic.
"""

import ast
from pathlib import Path

MIGRATION = (
    Path(__file__).parents[2]
    / "alembic"
    / "versions"
    / "2026-11-30_bookings_external_calendar.py"
)


def test_upgrade_sets_a_lock_timeout_before_creating_anything() -> None:
    module = ast.parse(MIGRATION.read_text())
    upgrade = next(
        node
        for node in module.body
        if isinstance(node, ast.FunctionDef) and node.name == "upgrade"
    )
    first = upgrade.body[0]
    assert isinstance(first, ast.Expr) and isinstance(first.value, ast.Call)
    statement = first.value.args[0]
    assert isinstance(statement, ast.Constant)
    assert statement.value == "SET LOCAL lock_timeout = '5s'"
