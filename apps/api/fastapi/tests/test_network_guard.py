import socket

import pytest

from tests.network_guard import NetworkBlockedError


def test_guard_blocks_outside_hosts_and_names_the_host() -> None:
    with pytest.raises(NetworkBlockedError, match="example.com"):
        socket.getaddrinfo("example.com", 443)
    with pytest.raises(NetworkBlockedError, match="example.org"):
        socket.create_connection(("example.org", 80), timeout=1)
    with pytest.raises(NetworkBlockedError, match="93.184.216.34"):
        socket.socket().connect(("93.184.216.34", 80))


def test_guard_allows_loopback() -> None:
    socket.getaddrinfo("localhost", 5432)


@pytest.mark.allow_network
def test_allow_network_marker_lifts_the_guard() -> None:
    # Resolution of a name may fail offline, but never with the guard's error.
    try:
        socket.getaddrinfo("example.com", 443)
    except OSError:
        pass


def test_guard_lets_address_literals_resolve_but_not_connect() -> None:
    # SSRF checks resolve literals such as 10.0.0.1 without touching the network.
    socket.getaddrinfo("10.1.2.3", None)
    socket.getaddrinfo("0x7f000001", None)
    with pytest.raises(NetworkBlockedError, match="10.1.2.3"):
        socket.create_connection(("10.1.2.3", 80), timeout=1)


def test_guard_fails_invalid_names_like_dns() -> None:
    with pytest.raises(socket.gaierror):
        socket.getaddrinfo("no-such-host.invalid", None)
