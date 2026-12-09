"""When a code request must prove it comes from a person (#3086).

Owner rules, 8 Dec 2026: Turnstile shows only on a risk signal, and it is always
on where Redis is missing. The decision is made here, on the server, from signals
the browser cannot set:

- a flagged network (``AUTH_TURNSTILE_FLAGGED_NETWORKS``, CIDR ranges);
- repeated requests: more than ``MAILBOX_FREE_REQUESTS`` code requests for one
  mailbox, or more than ``ADDRESS_FREE_REQUESTS`` from one client address, inside
  the window.

Every request counts, whether or not it passes, so a bot that skips the widget
only raises its own count. The decision uses the typed mailbox and the client
address only, never whether the account exists, so the reply stays the same for
every address.

It fails closed: no Redis configured, or Redis unreachable, means the check is
required. The limits in ``lockout.py`` keep applying either way.
"""

from __future__ import annotations

import ipaddress
import logging

from redis.asyncio import Redis

from src.rate_limit import report_store_unavailable, store_recovered
from src.redis_config import REQUEST_REDIS_TIMEOUT_SECONDS, redis_config

logger = logging.getLogger(__name__)

STORE_SOURCE = "auth code risk"
WINDOW_SECONDS = 3600
#: One code and one resend for a mailbox, then the check.
MAILBOX_FREE_REQUESTS = 2
#: A household or an office shares an address, so this is generous.
ADDRESS_FREE_REQUESTS = 5


def parse_networks(
    value: str,
) -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    """Comma-separated CIDR ranges; an entry that is not one is ignored."""
    networks: list[ipaddress.IPv4Network | ipaddress.IPv6Network] = []
    for entry in value.split(","):
        entry = entry.strip()
        if not entry:
            continue
        try:
            networks.append(ipaddress.ip_network(entry, strict=False))
        except ValueError:
            logger.warning("Ignoring an unusable AUTH_TURNSTILE_FLAGGED_NETWORKS entry")
    return tuple(networks)


def in_flagged_network(address: str | None, flagged: str) -> bool:
    """True when ``address`` (an IP or an IPv6 /64 bucket) is inside a flagged range."""
    if not address or not flagged.strip():
        return False
    try:
        ip = ipaddress.ip_network(address, strict=False)
    except ValueError:
        return False
    return any(ip.network_address in net for net in parse_networks(flagged))


class CodeRequestRisk:
    def __init__(
        self,
        *,
        redis_url: str | None,
        client: Redis | None = None,
        prefix: str = "coderisk",
    ) -> None:
        self._redis_url = redis_url
        self._client = client
        self._prefix = prefix

    async def _get_client(self) -> Redis | None:
        if self._client is not None:
            return self._client
        if not self._redis_url:
            return None
        self._client = Redis.from_url(
            self._redis_url,
            decode_responses=True,
            socket_timeout=REQUEST_REDIS_TIMEOUT_SECONDS,
            socket_connect_timeout=REQUEST_REDIS_TIMEOUT_SECONDS,
        )
        return self._client

    async def count(self, key: str) -> int | None:
        """Count one request on ``key`` and return the new total, or None when unknown."""
        try:
            client = await self._get_client()
            if client is None:
                return None
            full = f"{self._prefix}:{key}"
            # One MULTI transaction: the key is never left without a TTL.
            async with client.pipeline(transaction=True) as pipe:
                pipe.set(full, 0, nx=True, ex=WINDOW_SECONDS)
                pipe.incr(full)
                _, total = await pipe.execute()
        except Exception:
            logger.warning("Code risk count failed; the check stays on", exc_info=True)
            report_store_unavailable(STORE_SOURCE)
            return None
        store_recovered(STORE_SOURCE)
        return int(total)

    async def requires_check(
        self,
        *,
        address: str | None,
        mailbox: str,
        flagged_networks: str,
    ) -> bool:
        """Count this request and say whether it must pass Turnstile."""
        mailbox_total = await self.count(f"mbx:{mailbox}")
        address_total = await self.count(f"ip:{address}") if address else 0
        if mailbox_total is None or address_total is None:
            return True
        if in_flagged_network(address, flagged_networks):
            return True
        return (
            mailbox_total > MAILBOX_FREE_REQUESTS
            or address_total > ADDRESS_FREE_REQUESTS
        )


code_request_risk = CodeRequestRisk(redis_url=redis_config.REDIS_URL)
