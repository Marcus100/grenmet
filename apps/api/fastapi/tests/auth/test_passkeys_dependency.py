"""Smoke test: py_webauthn imports and runs on the pinned Python (ADR-0082)."""

import json

from webauthn import generate_registration_options, options_to_json


def test_generate_registration_options_runs() -> None:
    options = generate_registration_options(
        rp_id="barrels.gd",
        rp_name="Barrels",
        user_name="person@example.com",
        user_id=b"passkey-test-user-01",
    )

    assert options.rp.id == "barrels.gd"
    assert len(options.challenge) >= 32

    payload = json.loads(options_to_json(options))
    assert payload["rp"]["name"] == "Barrels"
    assert payload["user"]["name"] == "person@example.com"
