"""Running the main migrations in-process keeps the app's loggers (#2065).

``logging.config.fileConfig`` disables every logger that already exists unless told
otherwise. The test suite migrates its database inside the pytest process, so without
``disable_existing_loggers=False`` in ``alembic/env.py`` a logger such as ``src.email``
went silent for every later test, and tests that read its log lines failed by order.
"""

from pathlib import Path

ENV = Path(__file__).resolve().parents[1] / "alembic" / "env.py"


def test_env_keeps_existing_loggers() -> None:
    source = ENV.read_text()
    assert "fileConfig(config.config_file_name, disable_existing_loggers=False)" in (
        source
    )
