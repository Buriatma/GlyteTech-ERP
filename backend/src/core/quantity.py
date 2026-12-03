"""One quantity type for every request that carries a stock or line quantity."""

from decimal import Decimal
from typing import Annotated

from pydantic import AfterValidator

QUANTITY_PLACES = 3  # NUMERIC(12, 3)


def check_quantity_places(value: float) -> float:
    """Refuse a quantity with more than 3 decimal places.

    Amounts and stock are worked out from the value as sent but the column keeps 3
    places, so rounding silently would bill one quantity and store another. The
    check reads the shortest string form of the number (what the client typed), not
    float arithmetic, so 1.005 stays 3 places and 1.2345 stays 4.
    """
    if -Decimal(str(value)).normalize().as_tuple().exponent > QUANTITY_PLACES:
        raise ValueError("Quantity can have at most 3 decimal places")
    return value


# A float that has been checked; add Field(...) bounds as usual.
Quantity = Annotated[float, AfterValidator(check_quantity_places)]
