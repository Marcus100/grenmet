"""The Resend webhook logs event ids and counts, never the address (audit 28 Nov 2026)."""

import json
import logging

import httpx
import pytest

from src.config import settings
from src.email_config import email_settings

_URL = "/api/v1/webhooks/resend"
_ADDRESS = "private.reader@example.com"


@pytest.mark.usefixtures("db_async")
@pytest.mark.parametrize(
    "event",
    [
        {"type": "email.delivered", "data": {"email_id": "re_1", "to": [_ADDRESS]}},
        {
            "type": "email.bounced",
            "data": {
                "email_id": "re_2",
                "to": [_ADDRESS],
                "bounce": {"type": "Permanent"},
            },
        },
        {"type": "email.complained", "data": {"email_id": "re_3", "to": _ADDRESS}},
    ],
)
async def test_webhook_logs_do_not_name_the_recipient(
    async_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    event: dict[str, object],
) -> None:
    # Local, unsigned: the signature path has its own tests (test_webhooks.py).
    monkeypatch.setattr(email_settings, "RESEND_WEBHOOK_SECRET", None)
    monkeypatch.setattr(settings, "ENVIRONMENT", "local")
    with caplog.at_level(logging.INFO, logger="src.webhooks.router"):
        response = await async_client.post(
            _URL,
            content=json.dumps(event),
            headers={"content-type": "application/json"},
        )
    assert response.status_code == 200
    messages = [r.getMessage() for r in caplog.records]
    assert any("recipients=1" in m for m in messages)
    assert not any("private.reader" in m for m in messages)
