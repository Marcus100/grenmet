"""The shared outbound address rule (#2353): every refused class, IPv4 and IPv6."""

import pytest

from src.utils import safe_url

REFUSED = {
    # IPv4
    "loopback": "127.0.0.1",
    "loopback (other)": "127.8.9.10",
    "private 10/8": "10.0.0.1",
    "private 172.16/12": "172.16.5.4",
    "private 192.168/16": "192.168.1.1",
    "link-local": "169.254.10.20",
    "cloud metadata": "169.254.169.254",
    "shared CGNAT (Alibaba metadata)": "100.100.100.200",
    "IETF protocol (Oracle metadata)": "192.0.0.192",
    "unspecified": "0.0.0.0",
    "this network": "0.1.2.3",
    "broadcast": "255.255.255.255",
    "multicast": "224.0.0.1",
    "multicast (SSDP)": "239.255.255.250",
    "reserved": "240.0.0.1",
    "benchmark": "198.18.0.1",
    "documentation": "203.0.113.7",
    # IPv6
    "IPv6 loopback": "::1",
    "IPv6 unspecified": "::",
    "IPv6 link-local": "fe80::1",
    "IPv6 link-local with zone": "fe80::1%eth0",
    "IPv6 unique local": "fc00::1",
    "AWS IPv6 metadata": "fd00:ec2::254",
    "IPv6 site-local": "fec0::1",
    "IPv6 multicast": "ff02::1",
    "IPv6 documentation": "2001:db8::1",
    "IPv4-mapped loopback": "::ffff:127.0.0.1",
    "IPv4-mapped metadata": "::ffff:169.254.169.254",
    "IPv4-compatible loopback": "::127.0.0.1",
    "IPv4-compatible public": "::8.8.8.8",
    "NAT64 loopback": "64:ff9b::7f00:1",
    "NAT64 metadata": "64:ff9b::a9fe:a9fe",
    "NAT64 private": "64:ff9b::a00:1",
    "local NAT64": "64:ff9b:1::a00:1",
    "6to4 loopback": "2002:7f00:1::",
    "6to4 public": "2002:808:808::",
    "Teredo": "2001:0:4136:e378:8000:63bf:3fff:fdd2",
    "discard-only": "100::1",
    # Not an address at all
    "garbage": "not-an-address",
    "empty": "",
}

ALLOWED = {
    "public IPv4": "93.184.216.34",
    "public IPv4 (DNS)": "8.8.8.8",
    "public IPv6": "2606:4700::1111",
    "IPv4-mapped public": "::ffff:93.184.216.34",
    "NAT64 public": "64:ff9b::808:808",
}


@pytest.mark.parametrize("address", REFUSED.values(), ids=REFUSED.keys())
def test_non_public_addresses_are_refused(address: str) -> None:
    assert safe_url.is_public_ip(address) is False


@pytest.mark.parametrize("address", ALLOWED.values(), ids=ALLOWED.keys())
def test_public_addresses_are_allowed(address: str) -> None:
    assert safe_url.is_public_ip(address) is True


@pytest.mark.parametrize(
    "host",
    [
        "localhost",
        "LOCALHOST.",
        "localhost.localdomain",
        "api.localhost",
        "printer.local",
        "metadata.google.internal",
        "host.docker.internal",
        "box.localdomain",
    ],
)
def test_local_only_names_are_refused(host: str) -> None:
    assert safe_url.is_local_name(host) is True


@pytest.mark.parametrize("host", ["example.com", "internal.example.com", "local.gd"])
def test_public_names_are_not_local(host: str) -> None:
    assert safe_url.is_local_name(host) is False
