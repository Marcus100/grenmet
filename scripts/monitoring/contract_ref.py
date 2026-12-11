"""Pick the release tag whose contract production runs (#2927).

Prints a tag name such as ``v1.24.0``: the ref of the newest ``production``
deployment whose latest status is ``success`` (the deploy job runs in the
``production`` environment, so GitHub records one per release). When no such
deployment exists, it falls back to the newest release tag. Only a plain
``vX.Y.Z`` name is ever returned. Python standard library only; reads through
``gh api`` (read-only) and ``git ls-remote``.
"""

import json
import os
import re
import subprocess
import sys

TAG = re.compile(r"^v[0-9]+\.[0-9]+\.[0-9]+$")


def version_key(tag):
    return tuple(int(part) for part in tag[1:].split("."))


def newest_tag(ls_remote):
    """The highest plain release tag in ``git ls-remote --tags --refs`` output."""
    tags = [line.split("refs/tags/")[-1].strip() for line in ls_remote.splitlines()]
    tags = [tag for tag in tags if TAG.match(tag)]
    return max(tags, key=version_key) if tags else ""


def deployed_tag(deployments, latest_state):
    """Ref of the newest deployment whose latest status is success, or ''.

    ``deployments`` is the API list (newest first); ``latest_state(id)`` returns
    that deployment's newest status state. Refs that are not a plain release tag
    are skipped.
    """
    for deployment in deployments:
        ref = deployment.get("ref", "")
        if TAG.match(ref) and latest_state(deployment["id"]) == "success":
            return ref
    return ""


def gh_json(path):
    out = subprocess.run(
        ["gh", "api", path], check=True, capture_output=True, text=True, timeout=60
    )
    return json.loads(out.stdout)


def main():
    repo = os.environ["GH_REPO"]
    ref = ""
    try:
        deployments = gh_json(
            f"repos/{repo}/deployments?environment=production&per_page=30"
        )

        def latest_state(identifier):
            statuses = gh_json(
                f"repos/{repo}/deployments/{int(identifier)}/statuses?per_page=1"
            )
            return statuses[0]["state"] if statuses else ""

        ref = deployed_tag(deployments, latest_state)
    except (subprocess.SubprocessError, OSError, ValueError, KeyError, TypeError):
        ref = ""
    if not ref:
        print("No successful production deployment found; using the newest tag.", file=sys.stderr)
        listing = subprocess.run(
            ["git", "ls-remote", "--tags", "--refs", "origin", "v*"],
            check=True,
            capture_output=True,
            text=True,
            timeout=60,
        ).stdout
        ref = newest_tag(listing)
    if not ref:
        print("No release tag found.", file=sys.stderr)
        return 1
    print(ref)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
