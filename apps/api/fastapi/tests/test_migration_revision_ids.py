"""Every migration head has a revision id ending in its file's date.

``/utils/ready/`` tells a newer release's schema (ahead, safe for an older
image) from a wrong stamp by that date suffix (``src/utils/router.py``), so a
new migration must keep the convention: ``<slug><YYYYMMDD>`` in a file named
``YYYY-MM-DD_<slug>.py``.
"""

import re

from src.utils.router import _migration_heads, _script_directory

FILE_DATE = re.compile(r"(20\d{2})-(\d{2})-(\d{2})_")


def test_every_head_revision_id_ends_with_its_file_date() -> None:
    problems = []
    for head in sorted(_migration_heads()):
        script = _script_directory().get_revision(head)
        filename = (script.path or "").rsplit("/", 1)[-1]
        match = FILE_DATE.match(filename)
        if not match:
            problems.append(f"{head}: file {filename!r} is not dated YYYY-MM-DD_")
            continue
        expected = "".join(match.groups())
        if not head.endswith(expected):
            problems.append(f"{head}: id should end with {expected} ({filename})")
    assert not problems, "\n".join(problems)
