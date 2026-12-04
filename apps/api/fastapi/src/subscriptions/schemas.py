import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import EmailStr, Field, StringConstraints

from src.models import BaseModel


class SubscribeRequest(BaseModel):
    list_key: Annotated[
        str,
        StringConstraints(min_length=1, max_length=40, pattern=r"^[a-z0-9-]+$"),
    ] = Field(description="Mailing list key, e.g. 'signal'.")
    email: EmailStr = Field(max_length=254)
    # Cloudflare Turnstile token; required when TURNSTILE_ENABLED.
    turnstile_token: str | None = Field(default=None, max_length=2048)


class SiteSubscribeRequest(BaseModel):
    """Subscribe to the list of the public site named in the path."""

    email: EmailStr = Field(max_length=254)
    turnstile_token: str | None = Field(default=None, max_length=2048)


class SubscribeAccepted(BaseModel):
    message: str


class NewsletterTestRequest(BaseModel):
    """Staff test send: one address that has confirmed the newsletter."""

    email: EmailStr = Field(max_length=254)


class NewsletterTestAccepted(BaseModel):
    message: str
    queued: bool


class SubscribedList(BaseModel):
    """A mailing list the address behind the link is confirmed on."""

    list_key: str
    list_name: str


class SubscriptionPreferences(BaseModel):
    lists: list[SubscribedList]


class PreferencesUnsubscribeRequest(BaseModel):
    """The signed token from a mail, and the one list to stop."""

    token: str = Field(max_length=2048)
    list_key: Annotated[
        str,
        StringConstraints(min_length=1, max_length=40, pattern=r"^[a-z0-9-]+$"),
    ]


class AppOpenRequest(BaseModel):
    """Now open" mail for a launched app. Defaults to a dry run (counts only)."""

    dry_run: bool = Field(
        default=True,
        description="When true, only report the counts. Nothing is queued.",
    )


class AppOpenResult(BaseModel):
    app_id: str
    dry_run: bool
    # Confirmed, not yet mailed, not suppressed: the rows the run will mail.
    to_send: int
    # Confirmed rows already marked as mailed by an earlier run.
    already_sent: int
    # Confirmed rows skipped because the address is suppressed.
    suppressed: int
    queued: bool


class AdminMailingList(BaseModel):
    """One mailing list with how many addresses are in each state (admin zone)."""

    list_key: str
    name: str
    pending: int
    confirmed: int
    unsubscribed: int


class AdminMailingLists(BaseModel):
    lists: list[AdminMailingList]


class AdminListSubscriber(BaseModel):
    """One sign-up on a list. ``email`` is null once the address unsubscribed."""

    id: uuid.UUID
    email: str | None
    status: Literal["pending", "confirmed", "unsubscribed"]
    requested_at: datetime
    confirmed_at: datetime | None
    unsubscribed_at: datetime | None
