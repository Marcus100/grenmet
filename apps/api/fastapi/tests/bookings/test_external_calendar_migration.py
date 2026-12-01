"""The external calendar migration sets a lock timeout before it touches tables.

Its foreign keys take a lock on ``bookings.provider``; the migration must fail fast
rather than queue behind live traffic. Every statement it emits is checked, in source
order, not only the first one.
"""

import ast
from pathlib import Path

MIGRATION = (
    Path(__file__).parents[2]
    / "alembic"
    / "versions"
    / "2026-11-30_bookings_external_calendar.py"
)

LOCK_TIMEOUT = "SET LOCAL lock_timeout = '5s'"


def _operations(function_name: str) -> list[tuple[str, str]]:
    """Each ``op.<method>(<first argument>)`` call in the named function, in source
    order, as (method, first literal argument). Other calls, and ``op`` calls with no
    argument such as ``op.get_bind()`` (which emits no SQL), are ignored."""
    module = ast.parse(MIGRATION.read_text())
    function = next(
        node
        for node in module.body
        if isinstance(node, ast.FunctionDef) and node.name == function_name
    )
    calls = [
        node
        for node in ast.walk(function)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and isinstance(node.func.value, ast.Name)
        and node.func.value.id == "op"
        and node.args
    ]
    calls.sort(key=lambda node: (node.lineno, node.col_offset))
    operations: list[tuple[str, str]] = []
    for call in calls:
        first = call.args[0]
        assert isinstance(first, ast.Constant), f"{function_name}: non-literal argument"
        operations.append((call.func.attr, str(first.value)))
    return operations


def test_upgrade_sets_a_lock_timeout_before_creating_anything() -> None:
    operations = _operations("upgrade")
    assert operations[0] == ("execute", LOCK_TIMEOUT)


def test_upgrade_emits_exactly_the_two_tables_and_their_indexes_in_order() -> None:
    assert _operations("upgrade") == [
        ("execute", LOCK_TIMEOUT),
        ("create_table", "external_calendar_feed"),
        ("create_index", "ix_external_calendar_feed_organisation"),
        ("create_table", "external_busy_period"),
        ("create_index", "ix_external_busy_period_feed_starts"),
    ]


def test_downgrade_drops_only_the_two_new_tables_child_first() -> None:
    assert _operations("downgrade") == [
        ("drop_table", "external_busy_period"),
        ("drop_table", "external_calendar_feed"),
    ]
