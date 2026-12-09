"""POST to an address the caller has already validated, keeping the hostname.

The caller resolves and checks the host (``webhooks_out.ssrf``) and passes the
address it chose. This connects to that address, so a second DNS answer cannot
steer the request. The hostname still travels as ``Host`` and as the TLS server
name, so the receiver sees the name it expects.

The client must be built with ``follow_redirects=False`` and ``trust_env=False``
(see ``webhooks_out.delivery`` and ``cap.publish.publishers``): a redirect is a failure,
and proxy or netrc settings from the environment are never used.
"""

from collections.abc import Mapping
from urllib.parse import urlsplit

import httpx

TIMEOUT_SECONDS = 10.0


def pinned_url(url: str, address: str) -> str:
    """``url`` with its host replaced by ``address`` (port and path kept)."""
    parts = urlsplit(url)
    host = f"[{address}]" if ":" in address else address
    netloc = f"{host}:{parts.port}" if parts.port else host
    return parts._replace(netloc=netloc).geturl()


def host_header(url: str) -> str:
    """The ``Host`` value for ``url``: the hostname, bracketed for IPv6, plus any port."""
    parts = urlsplit(url)
    hostname = parts.hostname or ""
    host = f"[{hostname}]" if ":" in hostname else hostname
    return f"{host}:{parts.port}" if parts.port else host


async def post_pinned(
    client: httpx.AsyncClient,
    *,
    url: str,
    address: str,
    body: bytes,
    headers: Mapping[str, str],
) -> httpx.Response:
    """One POST to ``address`` for the host in ``url``. Raises only ``httpx`` errors."""
    hostname = urlsplit(url).hostname
    assert hostname is not None
    return await client.post(
        pinned_url(url, address),
        content=body,
        headers={**headers, "Host": host_header(url)},
        timeout=TIMEOUT_SECONDS,
        extensions={"sni_hostname": hostname},
    )
