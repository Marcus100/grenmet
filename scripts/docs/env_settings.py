#!/usr/bin/env python3
"""Environment settings the FastAPI service reads, as JSON (issue #2375).

Static: the source is parsed with ``ast`` and never imported, so no settings are
built and no environment is needed. Standard library only, so it runs with
Python 3.12+ (CI's runner Python included; 3.10 cannot parse the API source); API source in Python 3.14
syntax (unparenthesised ``except`` tuples) is read through ``parse_source``.

    python3 -I scripts/docs/env_settings.py <repository root>

Prints one JSON object:

- ``settings``: one entry per environment variable a pydantic ``BaseSettings``
  class in ``apps/api/fastapi/src`` reads (``env_prefix`` applied), plus the
  literal ``os.environ``/``os.getenv`` reads there;
- ``startup_required``: names the API refuses to start without outside local;
- ``deploy_required``: ``REQUIRED_SECRETS`` from ``scripts/production/render-env.py``.

Unsupported shapes (aliases, a non-literal ``env_prefix``) fail loudly instead of
producing a wrong reference.
"""

import ast
import json
import re
import sys
from pathlib import Path

API_SOURCE = Path("apps/api/fastapi/src")
RENDER_ENV = Path("scripts/production/render-env.py")
STARTUP_SECRETS = Path("startup_secrets.py")
REQUIRED_MESSAGE = re.compile(r"^([A-Z][A-Z0-9_]+) is required\b")
ALIAS_KEYWORDS = {"alias", "validation_alias"}


class UnsupportedSettings(ValueError):
    """A settings shape this reader cannot turn into a variable name."""


def _is_base_settings(node: ast.ClassDef) -> bool:
    for base in node.bases:
        name = base.attr if isinstance(base, ast.Attribute) else getattr(base, "id", "")
        if name == "BaseSettings":
            return True
    return False


def _call_name(node: ast.AST) -> str:
    if isinstance(node, ast.Call):
        func = node.func
        if isinstance(func, ast.Name):
            return func.id
        if isinstance(func, ast.Attribute):
            return func.attr
    return ""


def _env_prefix(node: ast.ClassDef, where: str) -> str:
    for statement in node.body:
        if not isinstance(statement, ast.Assign):
            continue
        if not any(
            isinstance(t, ast.Name) and t.id == "model_config"
            for t in statement.targets
        ):
            continue
        for keyword in getattr(statement.value, "keywords", []):
            if keyword.arg == "env_prefix":
                if not isinstance(keyword.value, ast.Constant) or not isinstance(
                    keyword.value.value, str
                ):
                    raise UnsupportedSettings(
                        f"{where}: env_prefix must be a string literal"
                    )
                return keyword.value.value
    return ""


def format_default(node: ast.AST) -> str:
    """A short, readable default: strings in double quotes, booleans lower case."""
    if isinstance(node, ast.Constant):
        value = node.value
        if value is None:
            return "unset"
        if isinstance(value, bool):
            return "true" if value else "false"
        if isinstance(value, str):
            return json.dumps(value)
        return repr(value)
    if _call_name(node) == "SecretStr" and len(node.args) == 1:
        return format_default(node.args[0])
    if isinstance(node, ast.Call) and _call_name(node) == "token_urlsafe":
        return "random at each start"
    try:
        return json.dumps(ast.literal_eval(node))
    except (ValueError, TypeError, SyntaxError):
        # A name, call or expression: the value is worked out in code.
        return "computed"


def _field_default(value: ast.AST | None, where: str) -> tuple[bool, str | None]:
    """(required, default) for one annotated assignment's value."""
    if value is None:
        return True, None
    if _call_name(value) == "Field":
        keywords = {keyword.arg: keyword.value for keyword in value.keywords}
        if ALIAS_KEYWORDS & keywords.keys():
            raise UnsupportedSettings(f"{where}: aliases are not supported")
        if "default" in keywords:
            return False, format_default(keywords["default"])
        if "default_factory" in keywords:
            return False, "computed"
        if value.args and not (
            isinstance(value.args[0], ast.Constant) and value.args[0].value is Ellipsis
        ):
            return False, format_default(value.args[0])
        return True, None
    return False, format_default(value)


def _reader(path: Path) -> str:
    """``auth/config.py`` -> ``auth``; ``config.py`` -> ``settings``."""
    parts = list(path.with_suffix("").parts)
    if parts[-1] == "config" and len(parts) > 1:
        parts.pop()
    elif parts == ["config"]:
        parts = ["settings"]
    return "/".join(parts)


def _settings_fields(tree: ast.Module, path: Path) -> list[dict]:
    rows: list[dict] = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.ClassDef) or not _is_base_settings(node):
            continue
        where = f"{path}:{node.name}"
        prefix = _env_prefix(node, where)
        for statement in node.body:
            if not isinstance(statement, ast.AnnAssign) or not isinstance(
                statement.target, ast.Name
            ):
                continue
            field = statement.target.id
            annotation = ast.unparse(statement.annotation)
            if (
                field.startswith("_")
                or field == "model_config"
                or annotation.startswith("ClassVar")
            ):
                continue
            required, default = _field_default(statement.value, f"{where}.{field}")
            rows.append(
                {
                    "name": f"{prefix}{field}".upper(),
                    "reader": _reader(path),
                    "source": f"{API_SOURCE / path}",
                    "secret_type": "SecretStr" in annotation,
                    "required": required,
                    "default": default,
                }
            )
    return rows


def _is_environ(node: ast.AST) -> bool:
    return (
        isinstance(node, ast.Attribute)
        and node.attr == "environ"
        and isinstance(node.value, ast.Name)
        and node.value.id == "os"
    )


def _direct_reads(tree: ast.Module, path: Path) -> list[dict]:
    """Literal ``os.environ.get``, ``os.getenv`` and ``os.environ[...]`` reads."""
    rows: list[dict] = []
    for node in ast.walk(tree):
        name_node: ast.AST | None = None
        default: str | None = "unset"
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            func = node.func
            is_get = func.attr == "get" and _is_environ(func.value)
            is_getenv = (
                func.attr == "getenv"
                and isinstance(func.value, ast.Name)
                and func.value.id == "os"
            )
            if (is_get or is_getenv) and node.args:
                name_node = node.args[0]
                if len(node.args) > 1:
                    default = format_default(node.args[1])
        elif (
            isinstance(node, ast.Subscript)
            and _is_environ(node.value)
            and isinstance(node.ctx, ast.Load)
        ):
            name_node = node.slice
            default = None
        if isinstance(name_node, ast.Constant) and isinstance(name_node.value, str):
            rows.append(
                {
                    "name": name_node.value,
                    "reader": _reader(path),
                    "source": f"{API_SOURCE / path}",
                    "secret_type": False,
                    "required": default is None,
                    "default": default,
                }
            )
    return rows


def _module_strings(tree: ast.Module, name: str) -> list[str]:
    """String items of a module-level tuple or list assigned to ``name``."""
    for statement in tree.body:
        targets: list[ast.AST] = []
        if isinstance(statement, ast.Assign):
            targets = statement.targets
        elif isinstance(statement, ast.AnnAssign):
            targets = [statement.target]
        if (
            any(isinstance(t, ast.Name) and t.id == name for t in targets)
            and statement.value is not None
        ):
            return [
                item.value
                for item in getattr(statement.value, "elts", [])
                if isinstance(item, ast.Constant)
            ]
    return []


def _startup_required(trees: dict[Path, ast.Module]) -> set[str]:
    """Names the API refuses to start without outside local.

    Three sources: ``REQUIRED_SSO_CLIENT_SECRETS``, each literal
    ``_validate_secret_strength("NAME", ...)`` call, and the ``"NAME is required"``
    messages of ``src/startup_secrets.py`` (only there: the migration scripts
    raise the same words for a missing database URL, which is not a start check).
    """
    names: set[str] = set()
    for path, tree in trees.items():
        names.update(_module_strings(tree, "REQUIRED_SSO_CLIENT_SECRETS"))
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr == "_validate_secret_strength"
                and node.args
                and isinstance(node.args[0], ast.Constant)
            ):
                names.add(node.args[0].value)
            if (
                path == STARTUP_SECRETS
                and isinstance(node, ast.Constant)
                and isinstance(node.value, str)
            ):
                match = REQUIRED_MESSAGE.match(node.value)
                if match:
                    names.add(match.group(1))
    return names


def _string_list(node: ast.AST) -> list[str]:
    """A list of string literals, or a comprehension of f-strings over one."""
    if isinstance(node, ast.List | ast.Tuple):
        values = [
            item.value
            for item in node.elts
            if isinstance(item, ast.Constant) and isinstance(item.value, str)
        ]
        if len(values) == len(node.elts):
            return values
    if (
        isinstance(node, ast.ListComp)
        and len(node.generators) == 1
        and isinstance(node.elt, ast.JoinedStr)
    ):
        generator = node.generators[0]
        if isinstance(generator.target, ast.Name) and not generator.ifs:
            items = _string_list(generator.iter)
            result = []
            for item in items:
                parts = []
                for piece in node.elt.values:
                    if isinstance(piece, ast.Constant):
                        parts.append(piece.value)
                    elif (
                        isinstance(piece.value, ast.Name)
                        and piece.value.id == generator.target.id
                    ):
                        parts.append(item)
                    else:
                        raise UnsupportedSettings(
                            "REQUIRED_SECRETS comprehension is too complex"
                        )
                result.append("".join(parts))
            return result
    raise UnsupportedSettings("REQUIRED_SECRETS must be built from string lists")


def deploy_required(source: str) -> list[str]:
    """``REQUIRED_SECRETS`` in render-env.py: one list plus any ``+=`` extensions."""
    names: list[str] = []
    for statement in ast.parse(source).body:
        if isinstance(statement, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == "REQUIRED_SECRETS"
            for t in statement.targets
        ):
            names = _string_list(statement.value)
        elif (
            isinstance(statement, ast.AugAssign)
            and isinstance(statement.target, ast.Name)
            and statement.target.id == "REQUIRED_SECRETS"
        ):
            names += _string_list(statement.value)
    if not names:
        raise UnsupportedSettings("REQUIRED_SECRETS not found in render-env.py")
    return names


# PEP 758 (Python 3.14): `except A, B:` without parentheses. The API source uses
# it, and older interpreters (CI's system python3) cannot parse it.
BARE_EXCEPT_TUPLE = re.compile(r"^(\s*except\s+)([^:(\n]+,[^:\n]+?)(\s*:)", re.MULTILINE)


def parse_source(text: str, filename: str) -> ast.AST:
    """``ast.parse`` that also accepts unparenthesised ``except`` tuples."""
    try:
        return ast.parse(text, filename=filename)
    except SyntaxError:
        return ast.parse(BARE_EXCEPT_TUPLE.sub(r"\1(\2)\3", text), filename=filename)


def collect(root: Path) -> dict:
    source_root = root / API_SOURCE
    trees = {
        path.relative_to(source_root): parse_source(
            path.read_text(encoding="utf-8"), str(path)
        )
        for path in sorted(source_root.rglob("*.py"))
    }
    settings: list[dict] = []
    for path, tree in trees.items():
        settings += _settings_fields(tree, path)
        settings += _direct_reads(tree, path)
    settings.sort(key=lambda row: (row["name"], row["reader"]))
    return {
        "settings": settings,
        "startup_required": sorted(_startup_required(trees)),
        "deploy_required": deploy_required(
            (root / RENDER_ENV).read_text(encoding="utf-8")
        ),
    }


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: env_settings.py <repository root>", file=sys.stderr)
        return 2
    try:
        result = collect(Path(argv[1]))
    except UnsupportedSettings as error:
        print(f"env_settings: {error}", file=sys.stderr)
        return 1
    json.dump(result, sys.stdout, indent=1, sort_keys=True)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
