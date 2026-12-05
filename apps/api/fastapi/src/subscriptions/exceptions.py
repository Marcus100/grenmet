from fastapi import status

from src.exceptions import AppException


class SubscriptionLinkInvalidError(AppException):
    """A preferences token is missing, forged, of another purpose or unknown.

    One message for all of them, so the reply never shows whether an address exists."""

    def __init__(self) -> None:
        super().__init__(
            "This link is not valid. It may have expired or already been used.",
            status.HTTP_400_BAD_REQUEST,
        )


class NewsletterRecipientNotConfirmedError(AppException):
    """A test send needs an address that has confirmed the newsletter."""

    def __init__(self) -> None:
        super().__init__(
            "That address has not confirmed the newsletter. Ask the reader to sign up "
            "and confirm first.",
            status.HTTP_409_CONFLICT,
        )


class AppNoticeNotFoundError(AppException):
    """Notify-me is only for coming-soon apps. A live, hidden or unknown id gets this."""

    def __init__(self) -> None:
        super().__init__("That app is not coming soon.", status.HTTP_404_NOT_FOUND)


class AppOpenNotLaunchedError(AppException):
    """The "now open" mail needs the app in ``app_waitlist.LAUNCHED_APPS`` (its name and URL)."""

    def __init__(self) -> None:
        super().__init__(
            "That app has not been moved to the launched list yet, so there is no "
            "name or link to send.",
            status.HTTP_409_CONFLICT,
        )


class AppOpenAlreadyQueuedError(AppException):
    """A "now open" send for this app is still queued. Wait for it to finish."""

    def __init__(self) -> None:
        super().__init__(
            "A now-open send for this app is already queued. Wait for it to finish "
            "before requesting another.",
            status.HTTP_409_CONFLICT,
        )


class MailingListNotFoundError(AppException):
    """The admin read of one list: the key is not a known mailing list."""

    def __init__(self) -> None:
        super().__init__("That mailing list does not exist.", status.HTTP_404_NOT_FOUND)
