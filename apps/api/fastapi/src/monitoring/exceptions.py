from fastapi import status

from src.exceptions import AppException


class ProbeRateLimitedError(AppException):
    """Too many probe calls from one address (429). Credentials are not checked first."""

    def __init__(self) -> None:
        super().__init__(
            "Too many requests",
            status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": "60"},
        )


class ClientErrorTooLargeError(AppException):
    """A phone-app error report over the size cap (413). Nothing is parsed."""

    def __init__(self) -> None:
        super().__init__("Report too large", status.HTTP_413_CONTENT_TOO_LARGE)


class ClientErrorRefusedError(AppException):
    """A phone-app error report that breaks the intake rules (422). Never echoes input."""

    def __init__(self) -> None:
        super().__init__("Report refused", status.HTTP_422_UNPROCESSABLE_CONTENT)
