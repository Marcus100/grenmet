import re
from pathlib import Path

from django.conf import settings
from django.test import SimpleTestCase

# pip-compile writes each pin at column 0 and its sha256 hashes on indented
# continuation lines. pip --require-hashes refuses any pin without them.
PIN_LINE = re.compile(r"^([A-Za-z0-9_.-]+)==\S+")
HASH_LINE = re.compile(r"^\s+--hash=sha256:[0-9a-f]{64}")


class RequirementsHashesTests(SimpleTestCase):
    def test_every_pinned_requirement_has_sha256_hashes(self):
        # The Dockerfile copies api/ to /surface, so the file sits at BASE_DIR.
        lines = (Path(settings.BASE_DIR) / "requirements.txt").read_text().splitlines()
        pins = []
        for line in lines:
            match = PIN_LINE.match(line)
            if match:
                pins.append([match.group(1), False])
            elif pins and HASH_LINE.match(line):
                pins[-1][1] = True
        self.assertGreater(len(pins), 100)
        unhashed = [name for name, has_hash in pins if not has_hash]
        self.assertEqual(unhashed, [])
