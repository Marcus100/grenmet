"""CAP webhook management: create and update (permission, SSRF refusal, secret once).

DNS is replaced: hostnames resolve from a table, and IP literals resolve to
themselves, the way ``getaddrinfo`` does. Nothing touches the network.
"""

import ipaddress
import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.cap import service as cap_service
from src.cap.exceptions import CapWebhookNotFoundError, CapWebhookUrlError
from src.cap.models import CapIntegrationStatus, CapJobEvent, CapWebhook
from src.cap.schemas import CapWebhookCreate, CapWebhookUpdate
from src.exceptions import AuthorizationError
from src.webhooks_out import ssrf
from src.worker.publishers import PublishError, publish_webhooks
from tests.factories import make_user

HOOK_URL = "https://hooks.test/cap"
DNS = {
    "hooks.test": ["93.184.216.34"],
    "rebind.hooks.test": ["10.0.0.7"],
}


@pytest.fixture(autouse=True)
def _table_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    async def resolve(host: str) -> list[str]:
        try:
            ipaddress.ip_address(host)
        except ValueError:
            return DNS.get(host, [])
        return [host]

    monkeypatch.setattr(ssrf, "resolve_host", resolve)


async def _create(db: AsyncSession, user: object, url: str = HOOK_URL) -> object:
    return await cap_service.create_webhook(
        session=db,
        current_user=user,  # type: ignore[arg-type]
        payload=CapWebhookCreate(name="Partner", url=url),
    )


async def test_create_requires_permission_and_writes_nothing(
    db_async: AsyncSession,
) -> None:
    user = await make_user(db_async)
    with pytest.raises(AuthorizationError):
        await _create(db_async, user)
    rows = await db_async.execute(select(CapWebhook))
    assert rows.scalars().first() is None


async def test_create_returns_the_secret_once_and_listing_never_does(
    db_async: AsyncSession,
) -> None:
    su = await make_user(db_async, superuser=True)
    created = await _create(db_async, su)

    assert len(created.signing_secret) >= 32
    stored = await db_async.get(CapWebhook, created.id)
    assert stored is not None
    assert stored.secret_ref == created.signing_secret
    assert stored.status == CapIntegrationStatus.ACTIVE

    listing = await cap_service.list_integrations(session=db_async, current_user=su)
    assert created.signing_secret not in repr(listing)
    assert "secret" not in repr(listing["webhooks"])


async def test_update_response_never_carries_the_secret(
    db_async: AsyncSession,
) -> None:
    su = await make_user(db_async, superuser=True)
    created = await _create(db_async, su)
    updated = await cap_service.update_webhook(
        session=db_async,
        current_user=su,
        webhook_id=created.id,
        payload=CapWebhookUpdate(name="Renamed"),
    )
    assert updated.name == "Renamed"
    assert not hasattr(updated, "signing_secret")
    assert "signing_secret" not in updated.model_dump()


@pytest.mark.parametrize(
    "url",
    [
        "http://hooks.test/cap",  # plain http
        "https://localhost/cap",  # name
        "https://127.0.0.1/cap",  # loopback literal
        "https://10.1.2.3/cap",  # private literal
        "https://169.254.169.254/latest/meta-data",  # link-local metadata
        "https://[::1]/cap",  # IPv6 loopback
        "https://user:pw@hooks.test/cap",  # credentials
        "https://rebind.hooks.test/cap",  # name that resolves to a private address
        "https://nowhere.test/cap",  # does not resolve
    ],
)
async def test_create_refuses_unsafe_targets_with_a_generic_422(
    db_async: AsyncSession, url: str
) -> None:
    su = await make_user(db_async, superuser=True)
    with pytest.raises(CapWebhookUrlError) as raised:
        await _create(db_async, su, url=url)

    assert raised.value.status_code == 422
    assert url not in str(raised.value)
    rows = await db_async.execute(select(CapWebhook))
    assert rows.scalars().first() is None


async def test_update_refuses_an_unsafe_url_and_keeps_the_stored_one(
    db_async: AsyncSession,
) -> None:
    su = await make_user(db_async, superuser=True)
    created = await _create(db_async, su)
    with pytest.raises(CapWebhookUrlError):
        await cap_service.update_webhook(
            session=db_async,
            current_user=su,
            webhook_id=created.id,
            payload=CapWebhookUpdate(url="https://127.0.0.1/steal"),
        )
    stored = await db_async.get(CapWebhook, created.id)
    assert stored is not None and stored.url == HOOK_URL


async def test_update_permission_and_unknown_id(db_async: AsyncSession) -> None:
    su = await make_user(db_async, superuser=True)
    created = await _create(db_async, su)
    plain = await make_user(db_async)
    with pytest.raises(AuthorizationError):
        await cap_service.update_webhook(
            session=db_async,
            current_user=plain,
            webhook_id=created.id,
            payload=CapWebhookUpdate(name="x"),
        )
    with pytest.raises(CapWebhookNotFoundError):
        await cap_service.update_webhook(
            session=db_async,
            current_user=su,
            webhook_id=uuid.UUID(int=1),
            payload=CapWebhookUpdate(name="x"),
        )


async def test_disabling_a_webhook_stops_delivery(db_async: AsyncSession) -> None:
    su = await make_user(db_async, superuser=True)
    created = await _create(db_async, su)
    await cap_service.update_webhook(
        session=db_async,
        current_user=su,
        webhook_id=created.id,
        payload=CapWebhookUpdate(status=CapIntegrationStatus.INACTIVE),
    )
    received: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        received.append(request)
        return httpx.Response(200)

    job = CapJobEvent(kind="publish.webhooks", payload={"event": "published"})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await publish_webhooks(session=db_async, job=job, http_client=client)

    assert received == []
    assert result == {"delivered": [], "count": 0}


async def test_delivery_refuses_a_row_that_resolves_to_a_private_address(
    db_async: AsyncSession,
) -> None:
    # A row written before the save-time guard existed is checked again on delivery.
    db_async.add(
        CapWebhook(
            name="legacy",
            url="https://rebind.hooks.test/cap",
            status=CapIntegrationStatus.ACTIVE,
        )
    )
    await db_async.commit()
    received: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        received.append(request)
        return httpx.Response(200)

    job = CapJobEvent(kind="publish.webhooks", payload={"event": "published"})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        with pytest.raises(PublishError) as raised:
            await publish_webhooks(session=db_async, job=job, http_client=client)

    assert received == []
    assert raised.value.details["failures"][0]["error"] == "unsafe webhook target"


async def test_the_route_creates_with_201_and_refuses_unsafe_urls_with_422(
    async_client: httpx.AsyncClient, superuser_token_headers_async: dict[str, str]
) -> None:
    created = await async_client.post(
        "/api/v1/cap/webhooks",
        json={"name": "Partner", "url": HOOK_URL},
        headers=superuser_token_headers_async,
    )
    assert created.status_code == 201
    body = created.json()
    assert body["signing_secret"]
    assert body["url"] == HOOK_URL

    refused = await async_client.post(
        "/api/v1/cap/webhooks",
        json={"name": "Bad", "url": "https://127.0.0.1/x"},
        headers=superuser_token_headers_async,
    )
    assert refused.status_code == 422
    assert "127.0.0.1" not in refused.text

    updated = await async_client.patch(
        f"/api/v1/cap/webhooks/{body['id']}",
        json={"status": "INACTIVE"},
        headers=superuser_token_headers_async,
    )
    assert updated.status_code == 200
    assert "signing_secret" not in updated.json()
    assert updated.json()["status"] == "INACTIVE"


async def test_the_route_refuses_a_user_without_the_permission(
    async_client: httpx.AsyncClient, normal_user_token_headers_async: dict[str, str]
) -> None:
    response = await async_client.post(
        "/api/v1/cap/webhooks",
        json={"name": "Partner", "url": HOOK_URL},
        headers=normal_user_token_headers_async,
    )
    assert response.status_code == 403
