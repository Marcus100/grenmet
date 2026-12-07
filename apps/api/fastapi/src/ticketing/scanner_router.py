"""Printix gate scanner: admit a scanned ticket and read the live count (ADR-0060).

Zone ``public`` (ADR-0025): no account. Each call presents the pairing secret as
``Authorization: Bearer <secret>``, and the secret is checked on every call. An
admission outcome is a 200 with a stable ``outcome`` code, not an error, so a
phone can show the result at once.

Limits: every scanner route is capped per client address (gate wifi shares one
address, so the cap is generous). The summary is also capped per pairing, keyed on
a hash of the presented secret, so one phone cannot poll the server. Scan caps are
counted in the service under the pairing's lock.
"""

from typing import Any

from fastapi import APIRouter, Request, status

from src.dependencies import SessionDep
from src.models import ApiError
from src.openapi_responses import RateLimitedBody, ResponseMap
from src.rate_limit import limiter, visitor_address

from . import constants, service
from .dependencies import PairingDep, secret_from_header
from .legacy_routes import add_retired_aliases
from .schemas import (
    TicketingEventSummary,
    TicketingOfflineList,
    TicketingOfflineSyncRequest,
    TicketingOfflineSyncResult,
    TicketingOfflineUnavailableBody,
    TicketingScanRequest,
    TicketingScanResult,
)

router = APIRouter(prefix="/ticketing/public", tags=["ticketing-scanner"])


ADDRESS_LIMIT = f"{constants.SCANNER_REQUESTS_PER_MINUTE}/minute"
SUMMARY_LIMIT = f"{constants.SUMMARY_READS_PER_MINUTE}/minute"
OFFLINE_LIST_LIMIT = f"{constants.OFFLINE_LIST_READS_PER_MINUTE}/minute"
OFFLINE_SYNC_LIMIT = f"{constants.OFFLINE_SYNC_REQUESTS_PER_MINUTE}/minute"

PAIRING_RESPONSES: ResponseMap = {
    401: {
        "model": ApiError,
        "description": "The pairing secret is missing, malformed or not recognised",
    },
    403: {
        "model": ApiError,
        "description": "The pairing has been revoked or has expired",
    },
}
RATE_LIMITED: ResponseMap = {
    429: {
        "model": RateLimitedBody,
        "description": (
            "Too many requests from this address, or too many scans from this pairing "
            "(unknown or typed-number caps); see Retry-After"
        ),
    },
}
OFFLINE_UNAVAILABLE: ResponseMap = {
    409: {
        "model": TicketingOfflineUnavailableBody,
        "description": (
            "Offline mode is off for this event, because some barcodes are its printed "
            "numbers or shorter than twelve characters. Use the live scanner."
        ),
    },
}


def _pairing_key(request: Request) -> str:
    """The summary's per-pairing bucket: a hash of the secret, never the secret."""
    secret = secret_from_header(request.headers.get("authorization"))
    if secret is None:
        return "ticketing-summary:none"
    return f"ticketing-summary:{service.hash_secret(secret)}"


@router.post(
    "/admissions",
    response_model=TicketingScanResult,
    status_code=status.HTTP_200_OK,
    summary="Admit a scanned ticket",
    description=(
        "Admits a scanned barcode value, or a typed printed number when the pairing "
        "allows typed numbers, to the pairing's event. Outcomes: admitted; "
        "already_admitted (with the first admission's time and gate); void; unknown "
        "(not a ticket for this event, whether or not it is one for another event); "
        "event_closed. Exactly one of two concurrent scans of the same ticket is "
        "admitted. Control characters are refused with 422."
    ),
    responses={**PAIRING_RESPONSES, **RATE_LIMITED},
)
@limiter.limit(ADDRESS_LIMIT, key_func=visitor_address)
async def admit_ticket_endpoint(
    *,
    request: Request,
    session: SessionDep,
    pairing: PairingDep,
    body: TicketingScanRequest,
) -> Any:
    del request  # slowapi reads it from the signature to key the limit
    return await service.admit(session, pairing, body.value)


@router.get(
    "/summary",
    response_model=TicketingEventSummary,
    summary="Live count for the pairing's event",
    description=(
        "The event's issued, admitted and not-yet-in counts, for the promoter's live "
        "view. Limited to 30 reads a minute per pairing."
    ),
    responses={**PAIRING_RESPONSES, **RATE_LIMITED},
)
@limiter.limit(ADDRESS_LIMIT, key_func=visitor_address)
@limiter.limit(SUMMARY_LIMIT, key_func=_pairing_key)
async def pairing_summary_endpoint(
    *, request: Request, session: SessionDep, pairing: PairingDep
) -> Any:
    del request  # slowapi reads it from the signature to key the limits
    return await service.event_summary(session, pairing.event_id)


# --- Offline scanning (ADR-0060, offline amendment) -------------------------


def _offline_list_key(request: Request) -> str:
    """The list's per-pairing bucket: a hash of the secret, never the secret."""
    secret = secret_from_header(request.headers.get("authorization"))
    if secret is None:
        return "ticketing-offline-list:none"
    return f"ticketing-offline-list:{service.hash_secret(secret)}"


def _offline_sync_key(request: Request) -> str:
    """The sync's per-pairing bucket: a hash of the secret, never the secret."""
    secret = secret_from_header(request.headers.get("authorization"))
    if secret is None:
        return "ticketing-offline-sync:none"
    return f"ticketing-offline-sync:{service.hash_secret(secret)}"


@router.get(
    "/offline-tickets",
    response_model=TicketingOfflineList,
    summary="The event's ticket list for offline checking",
    description=(
        "Every ticket on the pairing's event, so a phone can check tickets while it "
        "has no signal. Barcodes are never sent: each is an HMAC-SHA256 keyed with "
        "this pairing's hash_key, cut to 32 hex characters. States: valid, void, "
        "admitted (with the first admission's time and gate). No personal data. "
        "Refused with 409 (offline_not_available) when any barcode is its printed "
        "number or shorter than twelve characters, since the hashes could then be "
        "reversed. The key is known to the phone, so this stops correlation across "
        "pairings only, not guessing weak barcodes. Limited to 4 reads a minute per "
        "pairing."
    ),
    responses={**PAIRING_RESPONSES, **RATE_LIMITED, **OFFLINE_UNAVAILABLE},
)
@limiter.limit(ADDRESS_LIMIT, key_func=visitor_address)
@limiter.limit(OFFLINE_LIST_LIMIT, key_func=_offline_list_key)
async def offline_tickets_endpoint(
    *, request: Request, session: SessionDep, pairing: PairingDep
) -> Any:
    del request  # slowapi reads it from the signature to key the limits
    return await service.offline_tickets(session, pairing)


@router.post(
    "/offline-admissions",
    response_model=TicketingOfflineSyncResult,
    status_code=status.HTTP_200_OK,
    summary="Sync admissions made offline",
    description=(
        "Records up to 100 admissions a phone made while offline: the phone's "
        "reference, the scanned barcode value and the time. The server stays the "
        "source of truth: the first admission it records wins, and any other answer "
        "(already_admitted with the first time and gate, void, unknown, event_closed) "
        "is a conflict to show at the gate. Barcode only: a typed number is never "
        "looked up. A retried reference returns its first answer. Unknown values "
        "share the live cap of 20 a minute; past it, the rest of the batch is counted "
        "in deferred and must be sent again later. Other answers than admitted share "
        "a cap of 60 a minute; past it the rest is deferred. A scan synced more than "
        "12 hours after the close is event_closed. scanned_at must be between "
        "2020-01-01 UTC and a day ahead (else 422). Refused with 409 "
        "(offline_not_available) when any barcode is its printed number or shorter than "
        "twelve characters. Limited to 12 requests a minute per pairing."
    ),
    responses={**PAIRING_RESPONSES, **RATE_LIMITED, **OFFLINE_UNAVAILABLE},
)
@limiter.limit(ADDRESS_LIMIT, key_func=visitor_address)
@limiter.limit(OFFLINE_SYNC_LIMIT, key_func=_offline_sync_key)
async def offline_admissions_endpoint(
    *,
    request: Request,
    session: SessionDep,
    pairing: PairingDep,
    body: TicketingOfflineSyncRequest,
) -> Any:
    del request  # slowapi reads it from the signature to key the limits
    return await service.sync_offline_admissions(session, pairing, body.admissions)


add_retired_aliases(router)
