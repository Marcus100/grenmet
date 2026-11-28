"""Every bearer-token path checks that the token's session is still live.

Access tokens carry the id of the session they were minted from (``sid``).
``require_live_token_session`` refuses a token whose session was signed out,
revoked, replaced or deleted. A new dependency that authenticates a user from a
bearer token and forgets that call would let a token keep working after logout
for its whole lifetime (the 28 Nov 2026 break-test finding), so this test reads
the source and fails on any such function.

A function that resolves a user (calls ``get_authenticated_user``, or is
``user_for_app``) must also call ``require_live_token_session``. The exemptions
below authenticate from something other than a bearer JWT; each states why.
"""

import ast
from pathlib import Path

SRC = Path(__file__).resolve().parents[2] / "src"
CHECK = "require_live_token_session"
RESOLVERS = {"get_authenticated_user"}
ALWAYS_CHECKED = {"user_for_app"}

#: (module path relative to src, function name) -> why it needs no sid check.
EXEMPT = {
    ("dependencies.py", "get_authenticated_user"): "the resolver itself",
    (
        "auth/browser.py",
        "get_cookie_user",
    ): "cookie path: it loads the live session row by its secret "
    "(get_active_session_by_secret), so a revoked session is already refused",
}


def _calls(node: ast.AST) -> set[str]:
    names = set()
    for child in ast.walk(node):
        if isinstance(child, ast.Call):
            target = child.func
            if isinstance(target, ast.Name):
                names.add(target.id)
            elif isinstance(target, ast.Attribute):
                names.add(target.attr)
    return names


def _functions() -> list[tuple[str, ast.AsyncFunctionDef | ast.FunctionDef]]:
    found = []
    for path in sorted(SRC.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        relative = path.relative_to(SRC).as_posix()
        for node in ast.walk(tree):
            if isinstance(node, (ast.AsyncFunctionDef, ast.FunctionDef)):
                found.append((relative, node))
    return found


def test_every_user_resolver_checks_the_token_session() -> None:
    missing = []
    for module, function in _functions():
        if (module, function.name) in EXEMPT:
            continue
        calls = _calls(function)
        resolves = bool(calls & RESOLVERS) or function.name in ALWAYS_CHECKED
        if resolves and CHECK not in calls:
            missing.append(f"{module}:{function.lineno} {function.name}")
    assert not missing, (
        "These functions resolve a user without calling "
        f"{CHECK}; add the call before the user lookup, or add an exemption "
        "with its reason:\n" + "\n".join(missing)
    )


def test_exemptions_still_exist() -> None:
    """An exemption for a function that was renamed or removed is stale."""
    present = {(module, function.name) for module, function in _functions()}
    stale = sorted(
        f"{module} {name}" for module, name in EXEMPT if (module, name) not in present
    )
    assert not stale, f"Remove stale exemptions: {stale}"
