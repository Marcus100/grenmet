"""Typed errors for Salesbus. Another organisation's object is always 404."""

from fastapi import status

from src.exceptions import AppException


class RouteNotFoundError(AppException):
    def __init__(self) -> None:
        super().__init__("Route not found", status.HTTP_404_NOT_FOUND)


class RouteNameTakenError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "This organisation already has a route with that name",
            status.HTTP_409_CONFLICT,
        )


class RunNotFoundError(AppException):
    def __init__(self) -> None:
        super().__init__("Run not found", status.HTTP_404_NOT_FOUND)


class RunTakenError(AppException):
    """A driver tried to open a run another driver already started."""

    def __init__(self) -> None:
        super().__init__(
            "Another driver has started today's run of this route",
            status.HTTP_409_CONFLICT,
        )


class StopNotFoundError(AppException):
    """The stop is not on this run's route (or belongs to someone else)."""

    def __init__(self) -> None:
        super().__init__("Stop not found on this run", status.HTTP_404_NOT_FOUND)


class ContactNotFoundError(AppException):
    def __init__(self) -> None:
        super().__init__("Customer not found", status.HTTP_404_NOT_FOUND)


class LineItemNotFoundError(AppException):
    """A line names a product or unit this organisation does not have."""

    def __init__(self) -> None:
        super().__init__(
            "A line names a product or unit that was not found",
            status.HTTP_404_NOT_FOUND,
        )


class StopAlreadyVisitedError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "This stop already has a visit on this run", status.HTTP_409_CONFLICT
        )


class ArrivalOutsideRunError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "arrived_at is too far from the run's date",
            status.HTTP_422_UNPROCESSABLE_CONTENT,
        )


class LineTooLargeError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "A line carries more than 1,000,000,000 base units "
            "(quantity times units per unit)",
            status.HTTP_422_UNPROCESSABLE_CONTENT,
        )
