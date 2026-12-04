"""Commerce constants: the entitlement key, permission keys and money rules."""

from enum import Enum

#: Entitlement row key (``org.organisation_app.app_key``). Not in
#: ``entitlements.PRODUCTS`` yet: that would also make ``commerce.read`` and
#: ``commerce.write`` API-key scopes (ADR-0029). See ``AGENTS.md``.
APP_KEY = "commerce"

#: The till app (ADR-0063). Its session may call the commerce routes, but only for an
#: organisation entitled to this app as well as to commerce (``dependencies.py``).
SHOPKEEPER_APP = "shopkeeper"

SELL_KEY = "commerce.sell"
CATALOGUE_MANAGE_KEY = "commerce.catalogue.manage"
SETTINGS_MANAGE_KEY = "commerce.settings.manage"

#: Money is an integer count of minor units (cents). The ceiling is 100 million
#: XCD, far above any single price, and keeps the value inside a BIGINT check.
MAX_AMOUNT_MINOR = 10_000_000_000

PRODUCT_NAME_MAX_LENGTH = 120

UNIT_NAME_MAX_LENGTH = 60
#: Base units in one unit of a product (a case of 24 singles is 24).
MAX_UNITS_PER_UNIT = 1_000_000
BARCODE_MAX_LENGTH = 32
BARCODE_MIN_LENGTH = 4
#: Digits and letters, dots and dashes: EAN/UPC codes and shop-made codes alike.
BARCODE_PATTERN = rf"^[0-9A-Za-z.\-]{{{BARCODE_MIN_LENGTH},{BARCODE_MAX_LENGTH}}}$"
FAVOURITE_POSITION_MAX = 999

#: VAT rates are basis points (10000 = 100%). Off by default (ADR-0063, section 3).
DEFAULT_STANDARD_RATE_BP = 1500
MAX_RATE_BP = 10000
REGISTRATION_NUMBER_MAX_LENGTH = 40


class Currency(str, Enum):
    """ISO codes the commerce money columns accept. XCD first (ADR-0063, section 3)."""

    XCD = "XCD"


class BaseUnit(str, Enum):
    """The unit a product is counted in. Quantities arrive with the stock slice."""

    EACH = "each"
    KILOGRAM = "kg"
    GRAM = "g"
    LITRE = "l"
    MILLILITRE = "ml"
