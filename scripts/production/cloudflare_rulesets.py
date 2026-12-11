"""Shared helpers for the owner-run Cloudflare rule scripts.

cloudflare-cache-rules.py and cloudflare-origin-header.py each own the rules
whose ref starts with `grenmet-<environment>-` in one phase of the barrels.gd
zone. sync() rewrites only those, keeps every other rule as it is, prints the
plan, and writes only with apply=True. The API token comes from the
environment and is never printed.
"""

import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
API = "https://api.cloudflare.com/client/v4"
# Hostname prefixes (before BASE_DOMAIN) of the routers in docker-compose.deploy.yml.
# cloudflare-proxy.test.mjs fails when a router's host is in neither list.
PUBLIC_HOSTS = ("weather", "events", "bookings", "cap", "gmsdash", "signal", "mbia", "docs")
PRIVATE_HOSTS = ("api", "auth", "account", "admin", "gms", "cms", "adminer") + (
    # Planned hosts with no app yet: Traefik's unused-planned router redirects
    # them to the homepage (#1657). Never cached; listed so the origin header
    # reaches them. Move a host to its class when its app is built.
    "shop",
    "bus",
    "mail",
)
HOSTS_FILE = Path(__file__).with_name("cloudflare-hosts.json")
KEPT_FIELDS = ("id", "ref", "expression", "action", "action_parameters", "description", "enabled", "logging")


def edge_hosts(environment):
    """Names (without the domain) the edge allowlist admits: the Traefik routers
    plus the hosts in cloudflare-hosts.json, in a fixed order, no duplicates."""
    extra = json.loads(HOSTS_FILE.read_text())["extraProduction" if environment == "production" else "extraStaging"]
    return list(dict.fromkeys(PUBLIC_HOSTS + PRIVATE_HOSTS + tuple(extra)))


def phone_app_hosts():
    return json.loads(HOSTS_FILE.read_text())["phoneApps"]


def base_domain(environment):
    for line in (ROOT / f"infra/docker/{environment}.env").read_text().splitlines():
        if line.startswith("BASE_DOMAIN="):
            return line.split("=", 1)[1].strip()
    raise ValueError(f"BASE_DOMAIN missing from infra/docker/{environment}.env")


def host_set(prefixes, domain):
    return "{" + " ".join(f'"{prefix}.{domain}"' for prefix in prefixes) + "}"


def merge(current, environment, managed):
    """Foreign rules first, unchanged and in order; this environment's rules last."""
    prefix = f"grenmet-{environment}-"
    kept = [
        {key: rule[key] for key in KEPT_FIELDS if key in rule}
        for rule in current
        if not str(rule.get("ref", "")).startswith(prefix)
    ]
    return kept + managed


def comparable(rule_list):
    return [{key: rule.get(key) for key in KEPT_FIELDS if key != "id"} for rule in rule_list]


def call(method, path, token, body=None):
    request = urllib.request.Request(
        f"{API}{path}",
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        if method == "GET" and error.code == 404:
            return {"result": {"rules": []}}
        detail = error.read().decode(errors="replace")
        messages = (
            "; ".join(item.get("message", "") for item in json.loads(detail or "{}").get("errors", []))
            if detail.startswith("{")
            else detail[:300]
        )
        raise RuntimeError(f"Cloudflare API {method} answered {error.code}: {messages}") from None


def credentials():
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    zone = os.environ.get("CLOUDFLARE_ZONE_ID", "")
    if not token or not re.fullmatch(r"[0-9a-f]{32}", zone):
        raise ValueError("set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID (32 hex characters) first")
    return token, zone


def sync(phase, environment, managed, apply, label, limit, live_file=None):
    """Make this environment's rules in `phase` equal `managed`. Returns 0.

    With live_file the plan is made offline from a saved copy of the zone's rules and
    nothing can be written."""
    if live_file and apply:
        raise ValueError("--live-file is read-only; drop --apply")
    if live_file:
        token, path, current = None, None, load_live(live_file)
    else:
        token, zone = credentials()
        path = f"/zones/{zone}/rulesets/phases/{phase}/entrypoint"
        current = call("GET", path, token)["result"].get("rules") or []
    desired = merge(current, environment, managed)
    if comparable(desired) == comparable([{k: r.get(k) for k in KEPT_FIELDS if k in r} for r in current]):
        print(f"No change: {environment} {label} are already in place ({len(current)} rules in the zone).")
        return 0
    prefix = f"grenmet-{environment}-"
    before = {r.get("ref") for r in current if str(r.get("ref", "")).startswith(prefix)}
    after = {r["ref"] for r in managed}
    print(f"Zone {label}: {len(current)} now, {len(desired)} after (the free plan allows {limit}).")
    for ref in sorted(after - before):
        print(f"  add     {ref}")
    for ref in sorted(after & before):
        print(f"  replace {ref}")
    for ref in sorted(before - after):
        print(f"  remove  {ref}")
    if not apply:
        print("Dry run: nothing changed. --print shows the rules; re-run with --apply to write them.")
        return 0
    call("PUT", path, token, {"rules": desired})
    print(f"Applied {environment} {label}.")
    return 0


# --- Read-only planning from a saved copy of the zone's rules --------------------------


def load_live(path):
    """The zone's current rules from a JSON file: the API's answer, {"result": {"rules": [...]}},
    a ruleset, or a bare list. Lets a plan run with no token and no network."""
    data = json.loads(Path(path).read_text())
    if isinstance(data, dict):
        data = data.get("result", data)
    rules = data.get("rules") if isinstance(data, dict) else data
    if not isinstance(rules, list):
        raise TypeError(f"{path} holds no list of rules")
    return rules


def field_changes(current, wanted):
    """Names of the compared fields that differ between a live rule and a managed one."""
    return [key for key in KEPT_FIELDS if key != "id" and current.get(key) != wanted.get(key)]


def adopts(managed, rule):
    """A live rule is the managed one when the ref or description matches, or (for a rule
    made in the dashboard before this script) its expression names one of `adopt`."""
    if rule.get("ref") == managed["ref"] or rule.get("description") == managed["description"]:
        return True
    return any(f'"{text}"' in rule.get("expression", "") for text in managed.get("adopt", ()))


def kept(rules):
    return [{key: rule[key] for key in KEPT_FIELDS if key in rule} for rule in rules]


def merge_adopting(current, managed):
    """Zone-wide rules: managed ones replace the live rules they adopt, together and in order, at
    the position of the first adopted rule (or last when none exists). Every other rule keeps
    its place. Returns (rules, [(managed ref, live rule or None)])."""
    pairs, taken = [], set()
    for rule in managed:
        index = next(
            (i for i, live in enumerate(current) if i not in taken and adopts(rule, live)),
            None,
        )
        if index is not None:
            taken.add(index)
        pairs.append((rule["ref"], current[index] if index is not None else None))
    first = min(taken) if taken else len(current)
    foreign = [(i, rule) for i, rule in enumerate(current) if i not in taken]
    before = [rule for i, rule in foreign if i < first]
    after = [rule for i, rule in foreign if i >= first]
    clean = [{key: value for key, value in rule.items() if key != "adopt"} for rule in managed]
    return kept(before) + clean + kept(after), pairs


def sync_zone(phase, managed, apply, label, limit, live_file=None):
    """Like sync(), for rules that belong to the zone and not to one environment, adopting
    dashboard-made rules. With live_file the plan is made offline and nothing can be written."""
    if live_file and apply:
        raise ValueError("--live-file is read-only; drop --apply")
    if live_file:
        current, token, path = load_live(live_file), None, None
    else:
        token, zone = credentials()
        path = f"/zones/{zone}/rulesets/phases/{phase}/entrypoint"
        current = call("GET", path, token)["result"].get("rules") or []
    desired, pairs = merge_adopting(current, managed)
    wanted_cmp = comparable(desired)
    current_cmp = comparable([{k: r.get(k) for k in KEPT_FIELDS if k in r} for r in current])
    if wanted_cmp == current_cmp:
        print(f"No change: the {label} are already in place ({len(current)} rules in the zone).")
        return 0
    print(f"Zone {label}: {len(current)} now, {len(desired)} after (the free plan allows {limit}).")
    for rule, (ref, live) in zip(managed, pairs, strict=True):
        if live is None:
            print(f"  add     {ref}")
            continue
        changes = field_changes(live, rule)
        print(f"  replace {ref} (live: {live.get('description') or live.get('ref')}): "
              + (", ".join(changes) if changes else "same fields, new position"))
    if [r.get("ref") for r in current] != [r.get("ref") for r in desired] and not any(
        live is None for _, live in pairs
    ):
        print("  order   the managed rules are moved next to each other, in the order above")
    if not apply:
        print("Dry run: nothing changed. --print shows the rules; re-run with --apply to write them.")
        return 0
    call("PUT", path, token, {"rules": desired})
    print(f"Applied the {label}.")
    return 0
