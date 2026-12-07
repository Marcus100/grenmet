"""Module boundaries (ADR-0077): kernel, then platform, then products.

Reads every file under ``src/`` with ``ast`` (nothing is imported) and checks:

1. Every package under ``src/`` is classified in ``src/module_layers.py``.
2. Kernel files import no module (the composition roots excepted).
3. Platform modules never import a product module.
4. Product modules never import another product module.
5. No two platform modules import each other (direct pairs; longer cycles are
   a later slice of #2873).
6. ``NEVER_IMPORTS`` pairs never happen, with no allowlist (HR never imports
   cases or incidents, ADR-0079 decision 9).

Limits: string imports (``importlib.import_module("src.x")``, ``__import__``)
are not seen. Only the composition roots and kernel loaders use them today;
a module must not use them to step around this test.

Today's violations are listed in ``tests/snapshots/module_boundaries_allowlist.json``.
The list may only shrink: a new violation fails, and so does an entry that no
longer happens (delete it).

``MODULE_BOUNDARIES_UPDATE=1`` rewrites the list with stale entries removed and
never adds one. Only for a package rename, ``MODULE_BOUNDARIES_UPDATE=rename``
writes the current violations as they are; the review must see that the diff
only renames entries.
"""

from __future__ import annotations

import ast
import json
import os
import sys
from collections import defaultdict
from pathlib import Path

import pytest

from src import module_layers as layers

SRC = Path(__file__).resolve().parents[1] / "src"
ALLOWLIST = (
    Path(__file__).resolve().parent / "snapshots" / "module_boundaries_allowlist.json"
)

# Rule names, as used in the allowlist file.
KERNEL_RULE = "kernel imports a module"
PLATFORM_RULE = "platform imports a product"
PRODUCT_RULE = "product imports another product"
CYCLE_RULE = "platform modules import each other"


def _packages() -> set[str]:
    return {
        p.name
        for p in SRC.iterdir()
        if p.is_dir() and not p.name.startswith(("_", ".")) and any(p.rglob("*.py"))
    }


def _modules() -> frozenset[str]:
    return layers.PLATFORM_MODULES | layers.PRODUCT_MODULES


def _owner(rel: Path) -> str | None:
    """The module a file belongs to, or None for a kernel file."""
    top = rel.parts[0]
    if len(rel.parts) == 1 or top in layers.KERNEL_PACKAGES:
        return None
    return top


def _module_part(file: Path) -> list[str]:
    """Dotted package path of ``file`` relative to the repo's ``src`` parent."""
    rel = file.relative_to(SRC.parent).with_suffix("")
    parts = list(rel.parts)
    if parts[-1] == "__init__":
        parts.pop()
    return parts


def _targets(file: Path, tree: ast.AST) -> set[str]:
    """Top-level ``src`` packages that ``file`` imports, anywhere in the file."""
    found: set[str] = set()
    here = _module_part(file)
    is_package = file.name == "__init__.py"
    for node in ast.walk(tree):
        names: list[str] = []
        if isinstance(node, ast.Import):
            names = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                base = here if is_package else here[:-1]
                base = base[: len(base) - (node.level - 1)] if node.level > 1 else base
                module = ".".join([*base, node.module] if node.module else base)
            else:
                module = node.module or ""
            if module == "src":
                names = [f"src.{alias.name}" for alias in node.names]
            else:
                names = [module]
        for name in names:
            parts = name.split(".")
            if len(parts) >= 2 and parts[0] == "src":
                found.add(parts[1])
    return found


def _violations() -> dict[str, list[str]]:
    modules = _modules()
    found: dict[str, set[str]] = defaultdict(set)
    pairs: set[tuple[str, str]] = set()
    for file in sorted(SRC.rglob("*.py")):
        rel = file.relative_to(SRC)
        owner = _owner(rel)
        targets = _targets(file, ast.parse(file.read_text(encoding="utf-8")))
        for target in sorted(targets & modules):
            if target == owner:
                continue
            entry = f"{rel.as_posix()} -> {target}"
            if owner is None:
                if rel.as_posix() not in layers.COMPOSITION_ROOTS:
                    found[KERNEL_RULE].add(entry)
            elif owner in layers.PLATFORM_MODULES:
                if target in layers.PRODUCT_MODULES:
                    found[PLATFORM_RULE].add(entry)
                else:
                    pairs.add((owner, target))
            elif target in layers.PRODUCT_MODULES:
                found[PRODUCT_RULE].add(entry)
    for a, b in pairs:
        if a < b and (b, a) in pairs:
            found[CYCLE_RULE].add(f"{a} <-> {b}")
    return {rule: sorted(entries) for rule, entries in sorted(found.items())}


def test_every_package_is_classified() -> None:
    kernel = layers.KERNEL_PACKAGES
    platform = layers.PLATFORM_MODULES
    product = layers.PRODUCT_MODULES
    assert not (platform & product), "a module is in both layers"
    assert not (kernel & (platform | product)), "a kernel package is also a module"
    missing = _packages() - kernel - platform - product
    assert not missing, (
        f"classify {sorted(missing)} in src/module_layers.py: a platform module "
        "knows no product; a product module knows no other product (ADR-0077)"
    )


def test_module_boundaries_only_shrink() -> None:
    current = _violations()
    allowed: dict[str, list[str]] = json.loads(ALLOWLIST.read_text(encoding="utf-8"))
    mode = os.environ.get("MODULE_BOUNDARIES_UPDATE")
    if mode in {"1", "rename"}:
        if mode == "1":
            current_shrunk = {
                rule: [e for e in entries if e in set(allowed.get(rule, []))]
                for rule, entries in current.items()
            }
            written = {rule: e for rule, e in current_shrunk.items() if e}
        else:
            written = current
        ALLOWLIST.write_text(json.dumps(written, indent=2) + "\n", encoding="utf-8")
        allowed = written
    new = {
        rule: sorted(set(entries) - set(allowed.get(rule, [])))
        for rule, entries in current.items()
    }
    new = {rule: entries for rule, entries in new.items() if entries}
    gone = {
        rule: sorted(set(entries) - set(current.get(rule, [])))
        for rule, entries in allowed.items()
    }
    gone = {rule: entries for rule, entries in gone.items() if entries}
    assert not new, (
        "new cross-module imports break ADR-0077. Use the outbox, a platform hook, "
        f"or the module's API instead: {json.dumps(new, indent=2)}"
    )
    assert not gone, (
        "these allowlisted imports no longer happen; delete them from "
        f"tests/snapshots/module_boundaries_allowlist.json: {json.dumps(gone, indent=2)}"
    )


def _never_violations() -> list[str]:
    """``NEVER_IMPORTS`` pairs found under ``SRC``, as ``file -> target``."""
    found: list[str] = []
    for file in sorted(SRC.rglob("*.py")):
        rel = file.relative_to(SRC)
        owner = _owner(rel)
        banned = layers.NEVER_IMPORTS.get(owner or "", frozenset())
        if not banned:
            continue
        targets = _targets(file, ast.parse(file.read_text(encoding="utf-8")))
        found.extend(f"{rel.as_posix()} -> {t}" for t in sorted(targets & banned))
    return found


def test_hr_never_imports_safety_cases_or_incidents() -> None:
    assert layers.NEVER_IMPORTS["hr"] == {"cases", "incidents"}
    # A typo here would switch the rule off without a sound.
    for owner, banned in layers.NEVER_IMPORTS.items():
        assert {owner, *banned} <= _modules(), owner
    found = _never_violations()
    assert not found, (
        "HR and the staff directory must never import cases or incidents "
        f"(ADR-0079 decision 9); there is no allowlist for this rule: {found}"
    )


@pytest.mark.parametrize("owner", sorted(layers.NEVER_IMPORTS))
@pytest.mark.parametrize(
    ("place", "line"),
    [
        ("planted.py", "from src.cases import models"),
        ("planted.py", "import src.incidents.service"),
        ("planted.py", "import src.cases as safety"),
        ("planted.py", "from src import cases"),
        ("planted.py", "def later():\n    from src.incidents.models import Incident"),
        ("planted.py", "from .. import cases"),
        ("deep/planted.py", "from ...incidents import models"),
    ],
)
def test_the_never_rule_catches_each_import_form(
    owner: str,
    place: str,
    line: str,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    src = tmp_path / "src"
    planted = src / owner / place
    planted.parent.mkdir(parents=True)
    planted.write_text(line + "\n", encoding="utf-8")
    # The same import from a module the rule does not cover is not flagged.
    (src / "stores").mkdir()
    (src / "stores" / "planted.py").write_text(
        "from src.cases import models\n", encoding="utf-8"
    )
    monkeypatch.setattr(sys.modules[__name__], "SRC", src)
    found = _never_violations()
    assert len(found) == 1, found
    assert found[0].startswith(f"{owner}/{place} -> ")
