"""GET a URL from an address the caller has already checked, keeping the hostname.

The caller runs the public-host check (``src.cap.validation.ensure_public_host`` or
``src.webhooks_out.ssrf.check_url``) and passes the address it returned. The
connection goes to that address, so the name is not resolved again between the check
and the connection. The Host header and the TLS server name keep the original host,
so certificates still match. ``src.webhooks_out.pinned_post`` is the POST counterpart.

The request URL is rebuilt from parsed components that are re-encoded here. No
user-supplied string is sent as a whole URL. Only https is fetched, except plain http
when the caller allows it. Redirects are not followed, the timeout is fixed, and the
body is read with a size cap.

Every refusal raises ``PinnedFetchError`` with a ``code``. Callers turn it into their
own error and wording (``src.cap.safe_fetch`` keeps the CAP import messages). The
error never carries the URL.
"""

import asyncio
from dataclasses import dataclass
from typing import Literal
from urllib.parse import parse_qsl, quote, urlencode, urlsplit, urlunsplit

import httpx

TIMEOUT_SECONDS = 15.0
_PATH_SAFE = "/:@!$&'()*+,;=-._~%"

type RefusalCode = Literal[
    "scheme", "no_host", "port", "redirect", "too_large", "deadline", "transport"
]


class PinnedFetchError(Exception):
    """A fetch that was refused or failed. ``code`` says which; ``detail`` adds the
    exception type name for ``transport`` and nothing else."""

    def __init__(self, code: RefusalCode, detail: str = "") -> None:
        super().__init__(code if not detail else f"{code}: {detail}")
        self.code: RefusalCode = code
        self.detail = detail


@dataclass(frozen=True)
class Fetched:
    status: int
    headers: httpx.Headers
    body: bytes


async def fetch_pinned(
    client: httpx.AsyncClient,
    url: str,
    *,
    address: str | None,
    max_bytes: int,
    headers: dict[str, str] | None = None,
    allow_http: bool = False,
    total_timeout: float | None = None,
) -> Fetched:
    """GET ``url`` by connecting to ``address``. Raises ``PinnedFetchError`` on refusal.

    ``address`` is the address the public-host check returned. ``None`` (a test
    client with the host check bypassed) connects to the host name itself.
    ``total_timeout`` (seconds, optional) bounds the whole exchange: httpx's timeout
    applies per read, so a slow server sending a byte at a time could otherwise hold
    the request for minutes. Without it nothing changes.
    """
    parts = urlsplit(url)
    scheme = parts.scheme.lower()
    if scheme == "http":
        if not allow_http:
            raise PinnedFetchError("scheme")
    elif scheme != "https":
        raise PinnedFetchError("scheme")
    host = parts.hostname
    if not host:
        raise PinnedFetchError("no_host")
    try:
        port = parts.port
    except ValueError as exc:
        raise PinnedFetchError("port") from exc

    target = address or host
    connect_host = f"[{target}]" if ":" in target else target
    connect_netloc = f"{connect_host}:{port}" if port else connect_host
    path = quote(parts.path or "/", safe=_PATH_SAFE)
    query = urlencode(parse_qsl(parts.query, keep_blank_values=True))
    request_url = urlunsplit((scheme, connect_netloc, path, query, ""))

    host_header_name = f"[{host}]" if ":" in host else host
    host_header = f"{host_header_name}:{port}" if port else host_header_name
    extensions = {"sni_hostname": host} if scheme == "https" else {}
    request_headers = {**(headers or {}), "Host": host_header}
    try:
        async with (
            asyncio.timeout(total_timeout),
            client.stream(
                "GET",
                request_url,
                headers=request_headers,
                timeout=TIMEOUT_SECONDS,
                follow_redirects=False,
                extensions=extensions or None,
            ) as response,
        ):
            if response.status_code == 304:  # not modified: checked before redirects
                return Fetched(304, response.headers, b"")
            if response.is_redirect:
                raise PinnedFetchError("redirect")
            response.raise_for_status()
            chunks: list[bytes] = []
            total = 0
            async for chunk in response.aiter_bytes():
                total += len(chunk)
                if total > max_bytes:
                    raise PinnedFetchError("too_large")
                chunks.append(chunk)
            return Fetched(response.status_code, response.headers, b"".join(chunks))
    except TimeoutError as exc:
        raise PinnedFetchError("deadline") from exc
    except httpx.HTTPError as exc:
        raise PinnedFetchError("transport", type(exc).__name__) from exc
