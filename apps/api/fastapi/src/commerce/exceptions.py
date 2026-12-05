"""Typed errors for the commerce domain (ADR-0063)."""

from fastapi import status

from src.exceptions import AppException


class ProductNotFoundError(AppException):
    """Also raised for another organisation's product, so ids are not leaked."""

    def __init__(self) -> None:
        super().__init__("Product not found", status.HTTP_404_NOT_FOUND)


class ProductNameTakenError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "This organisation already has a product with that name",
            status.HTTP_409_CONFLICT,
        )


class BarcodeNotFoundError(AppException):
    """Also raised for another organisation's barcode, so codes are not leaked."""

    def __init__(self) -> None:
        super().__init__("No product has that barcode", status.HTTP_404_NOT_FOUND)


class BarcodeTakenError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "This organisation already has a unit with that barcode",
            status.HTTP_409_CONFLICT,
        )


class ClientIdReusedError(AppException):
    """A client ID that exists with a different body, or belongs to someone else.

    The message does not say which, so another organisation's IDs are not revealed.
    """

    def __init__(self) -> None:
        super().__init__(
            "id_reused: this client ID was already used for a different request",
            status.HTTP_409_CONFLICT,
        )


class PriceEffectiveFromTakenError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "This product already has a price starting at that time",
            status.HTTP_409_CONFLICT,
        )


class SaleNotFoundError(AppException):
    """Also raised for another organisation's sale, so ids are not leaked."""

    def __init__(self) -> None:
        super().__init__("Sale not found", status.HTTP_404_NOT_FOUND)


class SaleUnitNotFoundError(AppException):
    """A line names a unit this organisation does not have (or another's)."""

    def __init__(self) -> None:
        super().__init__(
            "A sale line names a product unit that was not found",
            status.HTTP_404_NOT_FOUND,
        )


class SaleTenderTooSmallError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "The cash given is less than the sale total",
            status.HTTP_400_BAD_REQUEST,
        )


class SaleTotalTooLargeError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "The sale total is above the largest amount allowed",
            status.HTTP_400_BAD_REQUEST,
        )


class SaleVatRateMismatchError(AppException):
    """The till's VAT rate differs from the one the server derives from settings."""

    def __init__(self) -> None:
        super().__init__(
            "A sale line's VAT rate does not match the organisation's VAT settings",
            status.HTTP_400_BAD_REQUEST,
        )


class SaleAlreadyVoidedError(AppException):
    def __init__(self) -> None:
        super().__init__("This sale is already voided", status.HTTP_409_CONFLICT)


class VoidNotVoidableError(AppException):
    def __init__(self) -> None:
        super().__init__("A void cannot be voided", status.HTTP_409_CONFLICT)


class SaleDateOutOfRangeError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "The date must be between 2000-01-01 and 2999-12-31",
            status.HTTP_400_BAD_REQUEST,
        )
