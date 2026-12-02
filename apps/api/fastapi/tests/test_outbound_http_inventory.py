"""Every module that makes an outbound network request is listed, with why it is safe (#2353).

A new HTTP client (or raw connection, or cloud SDK client) in a module not listed here
fails this test. Before listing it, decide whether a user, customer or organisation can
influence the URL. If they can, the request must go through the shared address rule
after DNS resolution (``src.utils.safe_url``, through ``src.webhooks_out.ssrf.check_url``
or ``src.cap.validation.ensure_public_host``), connect to the checked address
(``src.utils.pinned_post`` or ``src.cap.safe_fetch``) and never follow a redirect.
``tests/test_outbound_ssrf.py`` tests those fetchers.

Detection reads each module's syntax tree. Import aliases are resolved, so
``import httpx as h``, ``from httpx import AsyncClient`` and ``from urllib import
request`` all count. A module counts when it calls a sender below, or passes one to a
call (``functools.partial(httpx.AsyncClient, ...)``, ``factory=AsyncClient``). Importing
only exception or type names (``botocore.exceptions``) does not count.
"""

import ast
from collections.abc import Iterator
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[1] / "src"

#: Fully qualified callables that open a connection or build a client that does.
SENDERS = frozenset(
    {
        *(
            f"httpx.{name}"
            for name in (
                "AsyncClient",
                "Client",
                "AsyncHTTPTransport",
                "HTTPTransport",
                "get",
                "post",
                "put",
                "patch",
                "delete",
                "head",
                "options",
                "request",
                "stream",
            )
        ),
        *(
            f"requests.{name}"
            for name in (
                "get",
                "post",
                "put",
                "patch",
                "delete",
                "head",
                "options",
                "request",
                "Session",
                "session",
            )
        ),
        "requests.sessions.Session",
        "aiohttp.ClientSession",
        "aiohttp.request",
        "urllib.request.urlopen",
        "urllib.request.build_opener",
        "urllib.request.urlretrieve",
        "urllib3.PoolManager",
        "urllib3.ProxyManager",
        "urllib3.HTTPConnectionPool",
        "urllib3.HTTPSConnectionPool",
        "urllib3.request",
        "urllib3.connection_from_url",
        "http.client.HTTPConnection",
        "http.client.HTTPSConnection",
        "socket.create_connection",
        "socket.socket",
        "asyncio.open_connection",
        "pywebpush.webpush",
        "pywebpush.WebPusher",
        "boto3.client",
        "boto3.resource",
        "boto3.Session",
        "boto3.session.Session",
        "botocore.session.get_session",
        "botocore.session.Session",
    }
)

GUARDED = "user or customer URL: safe_url rule after DNS, pinned, no redirects"
CONFIG = "fixed or operator-configured URL; no user input in the host"

INVENTORY: dict[str, str] = {
    # User or customer chosen URLs.
    "webhooks_out/delivery.py": GUARDED,
    "worker/publishers.py": GUARDED,  # CAP webhooks
    "cap/service.py": GUARDED,  # CAP import from URL and registered feeds
    "bookings/external_calendar.py": GUARDED,
    "push/service.py": (
        "browser push endpoint: host must be a listed push service, https only "
        "(push.schemas.endpoint_is_allowed, checked when the subscription is saved)"
    ),
    # Fixed providers or settings only operators set.
    "auth/modern_service.py": CONFIG,  # Google sign-in
    "turnstile.py": CONFIG,  # Cloudflare Turnstile
    "email.py": CONFIG,  # EMAIL_RENDER_URL (the auth web app)
    "operational_metrics.py": CONFIG,  # WORKER_HEARTBEAT_URL
    "payments/providers/stripe.py": CONFIG,
    "payments/providers/wipay.py": CONFIG,
    "content_distribution/meta_graph.py": CONFIG,  # graph.facebook.com
    "flights/providers.py": CONFIG,  # OpenSky
    "models_guidance/providers.py": CONFIG,  # NOAA GFS
    "subscriptions/newsletter.py": CONFIG,  # NEWSLETTER_POSTS_FEED_URL
    "storage/service.py": CONFIG,  # S3 client: STORAGE_ENDPOINT_URL, server-chosen keys
    "worker/dispatch.py": (
        "shared client handed to job handlers; no handler sends it a user URL "
        "(CAP webhooks build their own pinned client)"
    ),
}


def _dotted(node: ast.expr) -> str | None:
    parts: list[str] = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if not isinstance(node, ast.Name):
        return None
    parts.append(node.id)
    return ".".join(reversed(parts))


def _aliases(tree: ast.Module) -> dict[str, str]:
    """Local name -> fully qualified name, for every import in the module."""
    names: dict[str, str] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.asname:
                    names[alias.asname] = alias.name
                else:
                    head = alias.name.split(".", 1)[0]
                    names[head] = head
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            for alias in node.names:
                names[alias.asname or alias.name] = f"{node.module}.{alias.name}"
    return names


def _qualified(node: ast.expr, aliases: dict[str, str]) -> str | None:
    dotted = _dotted(node)
    if dotted is None:
        return None
    head, _, rest = dotted.partition(".")
    if head not in aliases:
        return None
    return f"{aliases[head]}.{rest}" if rest else aliases[head]


def senders_in(source: str) -> set[str]:
    """The senders a module's source calls or passes to a call."""
    tree = ast.parse(source)
    aliases = _aliases(tree)
    found: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        candidates = [node.func, *node.args, *(k.value for k in node.keywords)]
        for candidate in candidates:
            name = _qualified(candidate, aliases)
            if name in SENDERS:
                found.add(name)
    return found


def _modules() -> Iterator[tuple[str, str]]:
    for path in SRC.rglob("*.py"):
        yield path.relative_to(SRC).as_posix(), path.read_text(encoding="utf-8")


def _outbound_modules() -> set[str]:
    return {name for name, source in _modules() if senders_in(source)}


def test_every_outbound_module_is_reviewed() -> None:
    unlisted = sorted(_outbound_modules() - INVENTORY.keys())
    assert not unlisted, (
        "Outbound network request in a module not reviewed for request forgery: "
        + ", ".join(unlisted)
        + ". Read this file's docstring, then add it to INVENTORY."
    )


def test_the_inventory_names_no_module_that_stopped_sending() -> None:
    stale = sorted(INVENTORY.keys() - _outbound_modules())
    assert not stale, "Remove from INVENTORY: " + ", ".join(stale)


@pytest.mark.parametrize(
    "source",
    [
        "import httpx\nhttpx.AsyncClient()",
        "import httpx as h\nh.get('u')",
        "from httpx import AsyncClient\nAsyncClient()",
        "from httpx import Client as C\nC()",
        "import functools, httpx\nfunctools.partial(httpx.AsyncClient, timeout=1)",
        "from httpx import AsyncClient\nmake(factory=AsyncClient)",
        "import requests\nrequests.post('u')",
        "import aiohttp\naiohttp.ClientSession()",
        "import urllib.request\nurllib.request.urlopen('u')",
        "from urllib import request\nrequest.urlopen('u')",
        "from urllib.request import urlopen\nurlopen('u')",
        "import urllib3\nurllib3.PoolManager()",
        "import http.client\nhttp.client.HTTPSConnection('h')",
        "from http.client import HTTPConnection\nHTTPConnection('h')",
        "import socket\nsocket.create_connection(('h', 80))",
        "from socket import create_connection\ncreate_connection(('h', 80))",
        "import asyncio\nasyncio.open_connection('h', 80)",
        "from pywebpush import webpush\nwebpush({})",
        "import boto3\nboto3.client('s3')",
        "from boto3 import resource\nresource('s3')",
        "import botocore.session\nbotocore.session.get_session()",
    ],
)
def test_every_way_of_writing_a_request_is_detected(source: str) -> None:
    assert senders_in(source)


@pytest.mark.parametrize(
    "source",
    [
        "import httpx\ndef f(c: httpx.AsyncClient) -> None: ...",
        "import httpx\ntry:\n    pass\nexcept httpx.HTTPError:\n    pass",
        "from botocore.exceptions import ClientError\nraise ClientError({}, 'op')",
        "import socket\nsocket.getaddrinfo('h', None)",
        "client.get('u')",
    ],
)
def test_types_exceptions_and_lookups_are_not_requests(source: str) -> None:
    assert not senders_in(source)
