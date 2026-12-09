"""The one address policy for outbound requests to a URL a user or customer chose (#2353).

Every fetch of such a URL (outbound webhooks, CAP webhooks, CAP import and feeds,
external booking calendars) resolves the host, refuses it unless every address is
public by ``is_public_ip``, then connects to the address it checked and never follows
a redirect (``src.webhooks_out.pinned_post``, ``src.webhooks_out.pinned_fetch``). The URL checks of each
caller live beside it (``src.webhooks_out.ssrf``, ``src.cap.validation``); the address
rule lives here so they cannot drift apart.

Refused: loopback, private (RFC 1918 and IPv6 unique local), link-local (which holds
the 169.254.169.254 cloud metadata address), shared address space (CGNAT, which holds
another metadata address, 100.100.100.200), unspecified, broadcast, multicast,
reserved, documentation and benchmark ranges, IPv6 site-local, the deprecated 6to4 and
IPv4-compatible forms, and IPv4-mapped and NAT64 (64:ff9b::/96) addresses unless the
IPv4 address they carry is public itself.
"""

import ipaddress

type IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address

#: Names that never resolve publicly: refused before any lookup.
LOCAL_NAMES = frozenset({"localhost", "localhost.localdomain"})
LOCAL_SUFFIXES = (".localhost", ".local", ".internal", ".localdomain")

_NAT64 = ipaddress.IPv6Network("64:ff9b::/96")
_IPV4_COMPATIBLE = ipaddress.IPv6Network("::/96")
_SITE_LOCAL = ipaddress.IPv6Network("fec0::/10")


def is_local_name(host: str) -> bool:
    """True for ``localhost`` and names under a local-only suffix."""
    lowered = host.lower().rstrip(".")
    return lowered in LOCAL_NAMES or lowered.endswith(LOCAL_SUFFIXES)


def _is_public(ip: IPAddress) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip in _SITE_LOCAL:
        return False
    return ip.is_global and not ip.is_multicast


def is_public_ip(address: str | IPAddress) -> bool:
    """True only for a globally routable unicast address (see the module docstring)."""
    try:
        ip = (
            address
            if isinstance(address, ipaddress.IPv4Address | ipaddress.IPv6Address)
            else ipaddress.ip_address(address.split("%", 1)[0])
        )
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return _is_public(ip.ipv4_mapped)
        if ip in _NAT64:
            return _is_public(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF))
        if ip.sixtofour is not None or ip in _IPV4_COMPATIBLE:
            # 6to4 relays and the IPv4-compatible form are deprecated: never used
            # by a real receiver, so refused whatever they carry.
            return False
    return _is_public(ip)
