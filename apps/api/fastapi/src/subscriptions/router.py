import uuid
from typing import Annotated

from fastapi import APIRouter, Path, Query, Request, status
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit import service as audit_service
from src.auth.policy import require_permission
from src.dependencies import CurrentUser, SessionDep, StepUpAdminUser
from src.exceptions import AppValidationError
from src.openapi_responses import (
    AUTHENTICATED,
    BAD_REQUEST,
    CONFLICT,
    NOT_FOUND,
    html_error,
)
from src.organisations import sites
from src.organisations.exceptions import PublicSiteNotFoundError
from src.pagination import PaginatedResponse, PaginationDep
from src.rate_limit import limiter
from src.turnstile import require_turnstile

from . import admin_lists, app_open, app_waitlist, newsletter, pages, service
from .constants import NEWSLETTER_TEST_PERMISSION, SUBSCRIPTIONS_READ_PERMISSION
from .exceptions import AppOpenAlreadyQueuedError, AppOpenNotLaunchedError
from .schemas import (
    AdminListSubscriber,
    AdminMailingList,
    AdminMailingLists,
    AppOpenRequest,
    AppOpenResult,
    NewsletterTestAccepted,
    NewsletterTestRequest,
    PreferencesUnsubscribeRequest,
    SiteSubscribeRequest,
    SubscribeAccepted,
    SubscribedList,
    SubscribeRequest,
    SubscriptionPreferences,
)

router = APIRouter(prefix="/subscriptions", tags=["subscriptions"])


@router.post(
    "",
    response_model=SubscribeAccepted,
    status_code=status.HTTP_202_ACCEPTED,
    deprecated=True,
    summary="Subscribe to a mailing list",
    description=(
        "Deprecated: use `POST /subscriptions/public/{site_key}`. "
        "Starts a double opt-in subscription and emails a confirmation link. "
        "The reply is identical whether or not the address is already known "
        "or suppressed. Notify-me lists (`app-open-*`) are refused as an unknown "
        "list: use `POST /subscriptions/public/apps/{app_id}/notify`."
    ),
    responses={**BAD_REQUEST},
)
@limiter.limit("5/minute")
async def subscribe(
    *, request: Request, session: SessionDep, body: SubscribeRequest
) -> SubscribeAccepted:
    site = await sites.resolve_public_site(session, body.list_key)
    await require_turnstile(
        request,
        body.turnstile_token,
        site.turnstile if site else None,
        session=session,
    )
    if app_waitlist.app_id_for(body.list_key) is not None:
        # Notify-me lists have their own route, with its coming-soon check and
        # per-address cap; refused here exactly like an unknown list (#3215).
        raise AppValidationError("Unknown mailing list")
    await service.subscribe(
        session=session, list_key=body.list_key, email=str(body.email)
    )
    return SubscribeAccepted(message=service.ACCEPTED_MESSAGE)


@router.post(
    "/public/{site_key}",
    response_model=SubscribeAccepted,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Subscribe to a site's mailing list",
    description=(
        "Starts a double opt-in subscription to the list of the public site "
        "named by `site_key` and emails a confirmation link. Applies the site's "
        "Turnstile policy. The reply is identical whether or not the address is "
        "already known or suppressed. 404 when the site is unknown, its "
        "organisation is suspended or it has no mailing list."
    ),
    responses={**BAD_REQUEST, **NOT_FOUND},
)
@limiter.limit("5/minute")
async def subscribe_to_site(
    *,
    request: Request,
    session: SessionDep,
    site_key: Annotated[str, Path(max_length=40)],
    body: SiteSubscribeRequest,
) -> SubscribeAccepted:
    site = await sites.require_public_site(session, site_key)
    if not site.accepts_subscriptions:
        raise PublicSiteNotFoundError()
    await require_turnstile(
        request, body.turnstile_token, site.turnstile, session=session
    )
    await service.subscribe(
        session=session, list_key=site.key, email=str(body.email), list_name=site.name
    )
    return SubscribeAccepted(message=service.ACCEPTED_MESSAGE)


@router.post(
    "/public/apps/{app_id}/notify",
    response_model=SubscribeAccepted,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Notify me when a coming-soon app opens",
    description=(
        "Starts a double opt-in sign-up to the notify list of one coming-soon Barrels "
        "app and emails a confirmation link. Only apps the catalogue marks coming soon "
        "are accepted: a live, hidden or unknown `app_id` gets 404. Applies the "
        "store's Turnstile policy. The reply is identical whether or not the address "
        "is already known, suppressed or over its sign-up cap."
    ),
    responses={**BAD_REQUEST, **NOT_FOUND},
)
@limiter.limit("10/minute")
async def notify_when_app_opens(
    *,
    request: Request,
    session: SessionDep,
    app_id: Annotated[str, Path(max_length=40)],
    body: SiteSubscribeRequest,
) -> SubscribeAccepted:
    store = await sites.require_public_site(session, app_waitlist.STORE_SITE_KEY)
    await require_turnstile(
        request, body.turnstile_token, store.turnstile, session=session
    )
    await service.subscribe_to_app_notice(
        session=session, app_id=app_id, email=str(body.email)
    )
    return SubscribeAccepted(message=service.ACCEPTED_MESSAGE)


@router.get(
    "/confirm",
    status_code=status.HTTP_303_SEE_OTHER,
    response_class=RedirectResponse,
    summary="Confirm a subscription",
    description=(
        "Follows the emailed confirmation link, then redirects to the list's "
        "site with a result in the query string."
    ),
)
@limiter.limit("30/minute")
async def confirm_subscription(
    *, request: Request, session: SessionDep, token: str
) -> RedirectResponse:
    _ = request
    url = await service.confirm(session=session, token=token)
    return RedirectResponse(url, status_code=status.HTTP_303_SEE_OTHER)


@router.get(
    "/unsubscribe",
    status_code=status.HTTP_303_SEE_OTHER,
    response_class=RedirectResponse,
    summary="Open the unsubscribe page",
    description=(
        "Follows an emailed unsubscribe link to the confirmation page at "
        "`/subscriptions/unsubscribe/confirm`. Changes nothing, so mail scanners that open "
        "links cannot unsubscribe anyone. The unsubscribe itself is `POST`."
    ),
    responses={**BAD_REQUEST},
)
@limiter.limit("30/minute")
async def unsubscribe(*, request: Request, token: str) -> RedirectResponse:
    _ = request
    return RedirectResponse(service.unsubscribe_confirm_url(token), status_code=303)


@router.get(
    "/unsubscribe/confirm",
    response_class=HTMLResponse,
    summary="Confirm an unsubscribe",
    description=(
        "HTML page that names the mailing list behind an unsubscribe token and "
        "offers the button that unsubscribes. Changes nothing. An invalid token "
        "gets a 400 page."
    ),
    responses=html_error("Invalid or expired link: an HTML page explains it"),
)
@limiter.limit("30/minute")
async def unsubscribe_confirm_page(
    *, request: Request, session: SessionDep, token: str
) -> HTMLResponse:
    _ = request
    list_name = await service.unsubscribe_context(session=session, token=token)
    if list_name is None:
        return HTMLResponse(pages.invalid(), status_code=status.HTTP_400_BAD_REQUEST)
    return HTMLResponse(
        pages.confirm_unsubscribe(
            list_name=list_name, action_url=service.unsubscribe_action_url(token)
        )
    )


@router.post(
    "/unsubscribe",
    response_class=HTMLResponse,
    summary="Unsubscribe from a mailing list",
    description=(
        "Stops the mailing list behind the token. Used by the confirmation page and "
        "by one-click mail clients (`List-Unsubscribe-Post`), so it answers with "
        "an HTML page and no redirect. Repeating it is harmless. An invalid token "
        "gets a 400 page and changes nothing."
    ),
    responses=html_error(
        "Invalid or expired link: an HTML page explains it and changes nothing"
    ),
)
@limiter.limit("30/minute")
async def stop_subscription(
    *, request: Request, session: SessionDep, token: str
) -> HTMLResponse:
    _ = request
    list_name = await service.unsubscribe(session=session, token=token)
    if list_name is None:
        return HTMLResponse(pages.invalid(), status_code=status.HTTP_400_BAD_REQUEST)
    return HTMLResponse(pages.unsubscribed(list_name=list_name))


@router.get(
    "/preferences",
    response_model=SubscriptionPreferences,
    summary="List the mailing lists behind an emailed link",
    description=(
        "For the signed token from a list email. Returns the lists the address is "
        "confirmed on, so the reader can stop each one. Read only. Any token that is "
        "missing, forged, expired or unknown gets the same 400."
    ),
    responses={**BAD_REQUEST},
)
@limiter.limit("30/minute")
async def get_preferences(
    *, request: Request, session: SessionDep, token: str
) -> SubscriptionPreferences:
    _ = request
    lists = await service.preferences(session=session, token=token)
    return SubscriptionPreferences(lists=[SubscribedList(**item) for item in lists])


@router.post(
    "/preferences/unsubscribe",
    response_model=SubscriptionPreferences,
    summary="Stop one mailing list from an emailed link",
    description=(
        "Stops `list_key` for the address behind `token` and returns the lists it is "
        "still confirmed on. Other lists and other addresses are never changed. A list "
        "the address is not on changes nothing. An invalid token gets the same 400 as "
        "`GET /subscriptions/preferences`."
    ),
    responses={**BAD_REQUEST},
)
@limiter.limit("30/minute")
async def unsubscribe_one_list(
    *, request: Request, session: SessionDep, body: PreferencesUnsubscribeRequest
) -> SubscriptionPreferences:
    _ = request
    lists = await service.unsubscribe_one_list(
        session=session, token=body.token, list_key=body.list_key
    )
    return SubscriptionPreferences(lists=[SubscribedList(**item) for item in lists])


@router.post(
    "/admin/newsletter/test",
    response_model=NewsletterTestAccepted,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Send a test copy of the climate newsletter",
    description=(
        "Queues one test copy of today's climate newsletter to an address that has "
        "confirmed the list, with a working unsubscribe link. Nothing goes to other "
        "subscribers. Needs `newsletter.send_test`. 409 when the address has not "
        "confirmed the newsletter."
    ),
    tags=["subscriptions"],
    responses={**AUTHENTICATED, **CONFLICT},
)
async def send_newsletter_test(
    *, session: SessionDep, current_user: CurrentUser, body: NewsletterTestRequest
) -> NewsletterTestAccepted:
    require_permission(
        current_user=current_user, permission_key=NEWSLETTER_TEST_PERMISSION
    )
    await newsletter.queue_test(session=session, email=str(body.email))
    return NewsletterTestAccepted(
        message="A test copy is queued for that address.", queued=True
    )


@router.post(
    "/admin/app-open/{app_id}",
    response_model=AppOpenResult,
    summary="Send the now-open mail for a launched app",
    description=(
        "Superuser only, with a fresh step-up (ADR-0070). For an app moved to the "
        "launched list, mails each **confirmed** address on its notify list once: "
        "pending, unsubscribed and suppressed addresses are never mailed, and a row "
        "already mailed is never mailed again. `dry_run` (the default) only reports "
        "the counts. Otherwise the run is queued on the outbox and the worker sends it "
        "in paced batches. Every call is audited. 409 when the app is not in the "
        "launched list, or a send for it is still queued."
    ),
    tags=["subscriptions"],
    responses={**AUTHENTICATED, **CONFLICT},
)
async def send_app_open(
    *,
    session: SessionDep,
    admin: StepUpAdminUser,
    app_id: Annotated[str, Path(max_length=40)],
    body: AppOpenRequest,
) -> AppOpenResult:
    if app_waitlist.launched_app(app_id) is None:
        raise AppOpenNotLaunchedError()
    counts = await app_open.counts(session, app_id)
    queued = False
    action = "dry_run"
    if not body.dry_run:
        action = "skipped"
        try:
            if counts.to_send:
                await app_open.request_send(
                    session, app_id=app_id, requested_by=admin.id
                )
                queued = True
                action = "queued"
        except AppOpenAlreadyQueuedError:
            action = "refused"
            await _audit_app_open(session, admin.id, app_id, counts, action, body)
            await session.commit()
            raise
    await _audit_app_open(session, admin.id, app_id, counts, action, body)
    await session.commit()
    return AppOpenResult(
        app_id=app_id,
        dry_run=body.dry_run,
        to_send=counts.to_send,
        already_sent=counts.already_sent,
        suppressed=counts.suppressed,
        queued=queued,
    )


async def _audit_app_open(
    session: AsyncSession,
    admin_id: uuid.UUID,
    app_id: str,
    counts: app_open.AppOpenCounts,
    action: str,
    body: AppOpenRequest,
) -> None:
    """Audit entry for every call of the admin action: who, which app, the counts
    and whether it was a dry run. No address is recorded."""
    audit_service.set_actor(session, admin_id)
    await audit_service.record_change(
        session,
        entity_type="subscriptions",
        entity_id=app_id,
        record_type="app_open_send",
        record_id=app_id,
        action=action,
        changes={
            "dry_run": (None, body.dry_run),
            "to_send": (None, counts.to_send),
            "already_sent": (None, counts.already_sent),
            "suppressed": (None, counts.suppressed),
            "set_aside_suppressed": (None, counts.set_aside_suppressed),
            "set_aside_deduped": (None, counts.set_aside_deduped),
        },
    )


_LIST_KEY = Path(max_length=40, pattern=r"^[a-z0-9-]+$")


@router.get(
    "/admin/lists",
    response_model=AdminMailingLists,
    summary="List mailing lists with sign-up counts",
    description=(
        "Every mailing list (newsletter, Notify me per app, GMS alerts, site lists), "
        "empty ones included, with how many addresses are pending, confirmed and "
        "unsubscribed. Counts only, no addresses. Needs `subscriptions.read`."
    ),
    tags=["subscriptions"],
    responses={**AUTHENTICATED},
)
async def admin_list_mailing_lists(
    *, session: SessionDep, current_user: CurrentUser
) -> AdminMailingLists:
    require_permission(
        current_user=current_user, permission_key=SUBSCRIPTIONS_READ_PERMISSION
    )
    return AdminMailingLists(lists=await admin_lists.list_lists(session))


@router.get(
    "/admin/lists/{list_key}",
    response_model=AdminMailingList,
    summary="Get one mailing list with its counts",
    description="Counts only, no addresses. Needs `subscriptions.read`. 404 for an unknown list.",
    tags=["subscriptions"],
    responses={**AUTHENTICATED, **NOT_FOUND},
)
async def admin_get_mailing_list(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    list_key: Annotated[str, _LIST_KEY],
) -> AdminMailingList:
    require_permission(
        current_user=current_user, permission_key=SUBSCRIPTIONS_READ_PERMISSION
    )
    return await admin_lists.get_list(session, list_key)


@router.get(
    "/admin/lists/{list_key}/subscribers",
    response_model=PaginatedResponse[AdminListSubscriber],
    summary="List the sign-ups of one mailing list",
    description=(
        "Sign-ups of one list, newest first, paged in SQL. Without `status` only "
        "pending and confirmed rows are returned. Unsubscribed rows never carry an "
        "email. Needs `subscriptions.read`; every read is audited as "
        "`mailing_list_read` (counts only). 404 for an unknown list."
    ),
    tags=["subscriptions"],
    responses={**AUTHENTICATED, **NOT_FOUND},
)
async def admin_list_mailing_list_subscribers(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    pagination: PaginationDep,
    list_key: Annotated[str, _LIST_KEY],
    subscriber_status: Annotated[
        admin_lists.SubscriberStatus | None, Query(alias="status")
    ] = None,
) -> PaginatedResponse[AdminListSubscriber]:
    require_permission(
        current_user=current_user, permission_key=SUBSCRIPTIONS_READ_PERMISSION
    )
    subscribers, count = await admin_lists.list_subscribers(
        session,
        current_user.id,
        list_key=list_key,
        status=subscriber_status,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    return PaginatedResponse(
        data=subscribers, count=count, page=pagination.page, size=pagination.size
    )
