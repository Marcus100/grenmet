"""Block real outbound network calls from tests (issue #2603).

Only loopback, the configured database host, the configured Redis host and
``host.docker.internal`` may be reached. Everything else raises
``NetworkBlockedError`` naming the host. Mark a test ``allow_network`` to opt out.
"""

import functools
import ipaddress
import socket
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from urllib.parse import urlsplit

_real_getaddrinfo = socket.getaddrinfo
_real_connect = socket.socket.connect
_real_connect_ex = socket.socket.connect_ex
_real_create_connection = socket.create_connection
_real_sendto = socket.socket.sendto


class NetworkBlockedError(BaseException):  # noqa: N818
    """BaseException on purpose: app code that fails open with ``except Exception``
    (e.g. src/auth/lockout.py) must not swallow a blocked call silently."""


def _is_loopback(host: str) -> bool:
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host.lower() == "localhost"


def _is_numeric_host(host: object) -> bool:
    """An address literal (any inet_aton form) resolves locally, with no DNS."""
    if not isinstance(host, str):
        return False
    try:
        _real_getaddrinfo(host, None, flags=socket.AI_NUMERICHOST)
    except OSError:
        return False
    return True


@functools.cache
def build_allowed_hosts(
    postgres_server: str, redis_urls: tuple[str, ...]
) -> frozenset[str]:
    hosts = {"localhost", "host.docker.internal", postgres_server}
    for redis_url in redis_urls:
        redis_host = urlsplit(redis_url).hostname
        if redis_host:
            hosts.add(redis_host)
    resolved: set[str] = set()
    for host in hosts:
        try:
            infos = _real_getaddrinfo(host, None)
        except OSError:
            continue
        resolved.update(str(info[4][0]) for info in infos)
    return frozenset({h.lower() for h in hosts} | resolved)


@contextmanager
def block_network(allowed: frozenset[str]) -> Iterator[None]:
    def check(host: object) -> None:
        if isinstance(host, bytes):
            host = host.decode()
        if host is None or host == "":
            return
        name = str(host).lower()
        if _is_loopback(name) or name in allowed:
            return
        raise NetworkBlockedError(
            f"Real network call to {name!r} blocked in tests; mock it, or mark "
            "the test @pytest.mark.allow_network."
        )

    def guarded_getaddrinfo(host: Any, *args: Any, **kwargs: Any) -> Any:
        if isinstance(host, str) and host.lower().rstrip(".").endswith(".invalid"):
            # RFC 6761: never resolves. Fail like DNS would, without a lookup.
            raise socket.gaierror(socket.EAI_NONAME, "Name or service not known")
        if not _is_numeric_host(host):
            check(host)
        return _real_getaddrinfo(host, *args, **kwargs)

    def _check_address(sock: socket.socket, address: Any) -> None:
        if sock.family in (socket.AF_INET, socket.AF_INET6):
            check(address[0])

    def guarded_connect(self: socket.socket, address: Any) -> Any:
        _check_address(self, address)
        return _real_connect(self, address)

    def guarded_connect_ex(self: socket.socket, address: Any) -> Any:
        _check_address(self, address)
        return _real_connect_ex(self, address)

    def guarded_sendto(self: socket.socket, data: Any, *args: Any) -> Any:
        if args:
            _check_address(self, args[-1])
        return _real_sendto(self, data, *args)

    def guarded_create_connection(address: Any, *args: Any, **kwargs: Any) -> Any:
        check(address[0])
        return _real_create_connection(address, *args, **kwargs)

    socket.getaddrinfo = guarded_getaddrinfo
    setattr(socket.socket, "connect", guarded_connect)
    setattr(socket.socket, "connect_ex", guarded_connect_ex)
    setattr(socket.socket, "sendto", guarded_sendto)
    socket.create_connection = guarded_create_connection
    try:
        yield
    finally:
        socket.getaddrinfo = _real_getaddrinfo
        setattr(socket.socket, "connect", _real_connect)
        setattr(socket.socket, "connect_ex", _real_connect_ex)
        setattr(socket.socket, "sendto", _real_sendto)
        socket.create_connection = _real_create_connection
