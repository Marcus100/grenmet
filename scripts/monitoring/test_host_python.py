"""The monitoring scripts run on the servers' own /usr/bin/python3 (Ubuntu 24.04,
Python 3.12; probes.service), not on the API's Python 3.14.

Ruff formats for 3.14 and drops the brackets around ``except (A, B):`` (PEP
758), which Python 3.12 cannot parse. Those lines carry ``# fmt: skip``; this
test fails if one is lost.
"""

import ast
import unittest
from pathlib import Path

HOST_PYTHON = (3, 12)
HERE = Path(__file__).resolve().parent


class HostPythonTests(unittest.TestCase):
    def test_every_script_parses_on_the_host_python(self):
        scripts = sorted(HERE.glob("*.py"))
        self.assertTrue(scripts)
        for script in scripts:
            with self.subTest(script=script.name):
                ast.parse(
                    script.read_text(encoding="utf-8"),
                    filename=script.name,
                    feature_version=HOST_PYTHON,
                )

    def test_the_check_rejects_unbracketed_except(self):
        source = "try:\n    pass\nexcept OSError, ValueError:\n    pass\n"
        with self.assertRaises(SyntaxError):
            ast.parse(source, feature_version=HOST_PYTHON)


if __name__ == "__main__":
    unittest.main()
