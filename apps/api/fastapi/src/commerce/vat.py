"""VAT arithmetic for the commerce core (ADR-0063, section 3). Pure integers.

Prices include VAT. The VAT inside a price is round(price x rate / (1 + rate)),
rounded half up, computed in integers so no float ever reaches a receipt. A
receipt shows VAT only for a registered business, and zero-rated products carry
none.
"""

from src.commerce.constants import MAX_AMOUNT_MINOR

#: Rates are basis points: 1500 is 15%, 10000 is 100%.
BASIS_POINTS = 10_000


def line_vat_minor(price_minor: int, rate_bp: int) -> int:
    """The VAT inside a VAT-inclusive price, in minor units.

    Never more than the price. Refuses values outside the money and rate ranges.
    """
    if not 0 <= price_minor <= MAX_AMOUNT_MINOR:
        raise ValueError("price_minor is out of range")
    if not 0 <= rate_bp <= BASIS_POINTS:
        raise ValueError("rate_bp is out of range")
    if price_minor == 0 or rate_bp == 0:
        return 0
    denominator = BASIS_POINTS + rate_bp
    return (2 * price_minor * rate_bp + denominator) // (2 * denominator)


def receipt_vat_minor(
    price_minor: int, rate_bp: int, *, vat_registered: bool, zero_rated: bool
) -> int:
    """The VAT a receipt line shows: none unless registered and not zero-rated."""
    if not vat_registered or zero_rated:
        return 0
    return line_vat_minor(price_minor, rate_bp)
