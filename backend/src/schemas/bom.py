from decimal import ROUND_HALF_UP, Decimal

from pydantic import BaseModel, Field, field_validator
from typing import Optional
from datetime import datetime

from src.core.document_limits import QUANTITY_STORAGE_CUTOFF


def _at_least_one_thousandth(value: float) -> float:
    """The column holds 3 decimal places, so a smaller quantity would be saved as 0 and never used up."""
    if Decimal(str(value)).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP) < Decimal("0.001"):
        raise ValueError("Quantity must be at least 0.001")
    return value


class BOMComponentOut(BaseModel):
    """BOM component with product details"""
    id: int
    product_id: int
    component_product_id: int
    quantity_required: float
    created_at: Optional[datetime] = None
    
    # Denormalized component product info
    component_sku: str
    component_name: str
    component_price: float
    component_unit: str
    component_allow_decimal: bool


class BOMCreate(BaseModel):
    """Create a new BOM entry"""
    product_id: int
    component_product_id: int
    quantity_required: float = Field(gt=0, lt=QUANTITY_STORAGE_CUTOFF, allow_inf_nan=False)

    _minimum_quantity = field_validator("quantity_required")(_at_least_one_thousandth)


class BOMUpdate(BaseModel):
    """Update a BOM entry"""
    quantity_required: float = Field(gt=0, lt=QUANTITY_STORAGE_CUTOFF, allow_inf_nan=False)

    _minimum_quantity = field_validator("quantity_required")(_at_least_one_thousandth)


class ProduceRequest(BaseModel):
    """Request to produce an item"""
    product_id: int
    quantity: float = Field(gt=0, allow_inf_nan=False)
    notes: Optional[str] = None

    @field_validator("notes")
    @classmethod
    def _blank_notes_become_none(cls, value: Optional[str]) -> Optional[str]:
        """Treat blank/whitespace-only notes as no notes."""
        if value is not None:
            value = value.strip()
            if not value:
                return None
        return value


class ProductionTransactionOut(BaseModel):
    """Production transaction response"""
    id: int
    company_id: int
    product_id: int
    quantity_produced: float
    user_id: int
    notes: Optional[str] = None
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class PaginatedProductionTransactionOut(BaseModel):
    """Paginated production transactions"""
    items: list[ProductionTransactionOut]
    total: int
    page: int
    page_size: int
    total_pages: int
