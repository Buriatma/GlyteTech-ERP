from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from pydantic import BaseModel, Field, field_validator, model_validator
from typing import List, Optional

from src.core.document_limits import MONEY_LIMIT, MONEY_STORAGE_CUTOFF


PAYMENT_VOUCHER_TYPES = ("receipt", "payment", "opening_balance")


def _stored_amount(amount: float) -> Decimal:
    """The amount as the Numeric(10, 2) column will hold it, so "zero" is judged after rounding."""
    return Decimal(str(amount)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class PaymentInvoiceAllocationCreate(BaseModel):
    invoice_id: int
    # Non-finite / out-of-range values blow Numeric(10,2) and break the payments list.
    # The cutoff accounts for PostgreSQL rounding before the overflow check.
    allocated_amount: float = Field(lt=MONEY_STORAGE_CUTOFF, allow_inf_nan=False)
    # TDS kept back on this invoice (#768, #770). Not cash, so it does not count
    # towards the receipt/payment amount; with allocated_amount it settles the
    # invoice. A non-zero amount needs a TDS section in force on the invoice date.
    # None (left out) means no TDS. The range lives in the validator, not in
    # Field(ge/lt), which keeps the MCP tool schema short.
    tds_amount: float | None = Field(default=None, allow_inf_nan=False)
    tds_section_id: int | None = None

    @field_validator("tds_amount")
    @classmethod
    def _tds_amount_in_range(cls, value: float | None) -> float | None:
        if value is not None and not (0 <= value < MONEY_STORAGE_CUTOFF):
            raise ValueError(f"tds_amount must be at least 0 and below {MONEY_LIMIT:,}")
        return value


class PaymentInvoiceAllocationOut(BaseModel):
    id: int | None = None
    invoice_id: int
    invoice_number: str | None = None
    invoice_date: datetime | None = None
    due_date: datetime | None = None
    allocated_amount: float
    tds_amount: float = 0
    tds_section_id: int | None = None
    tds_section_ref: str | None = None
    tds_rate: float | None = None
    tds_base_amount: float | None = None
    tds_certificate_received: bool = False

    class Config:
        from_attributes = True


class PaymentUpdate(BaseModel):
    voucher_type: str
    # Lower bound allows negative opening_balance; both sides use the storage
    # cutoff so values that PostgreSQL would round into Numeric(10,2) overflow
    # (for example 99,999,999.996) are rejected here instead of surfacing as 500s.
    amount: float = Field(gt=-MONEY_STORAGE_CUTOFF, lt=MONEY_STORAGE_CUTOFF, allow_inf_nan=False)
    account_id: int | None = None
    date: datetime | None = None
    mode: str | None = None
    reference: str | None = None
    notes: str | None = None
    invoice_allocations: list[PaymentInvoiceAllocationCreate] | None = None

    @field_validator("voucher_type")
    @classmethod
    def validate_voucher_type(cls, value: str) -> str:
        if value not in PAYMENT_VOUCHER_TYPES:
            raise ValueError("voucher_type must be 'receipt', 'payment' or 'opening_balance'")
        return value

    @model_validator(mode="after")
    @classmethod
    def validate_amount(cls, values: "PaymentUpdate") -> "PaymentUpdate":
        if values.voucher_type == "opening_balance":
            if _stored_amount(values.amount) == 0:
                raise ValueError("amount must be non-zero for opening_balance")
            return values

        if _stored_amount(values.amount) <= 0:
            raise ValueError("amount must be greater than 0")
        return values


class PaymentCreate(BaseModel):
    ledger_id: int | None = None
    voucher_type: str  # "receipt", "payment" or "opening_balance"
    # Lower bound allows negative opening_balance; both sides use the storage
    # cutoff so values that PostgreSQL would round into Numeric(10,2) overflow
    # (for example 99,999,999.996) are rejected here instead of surfacing as 500s.
    amount: float = Field(gt=-MONEY_STORAGE_CUTOFF, lt=MONEY_STORAGE_CUTOFF, allow_inf_nan=False)
    account_id: int | None = None
    date: datetime | None = None
    mode: str | None = None
    reference: str | None = None
    notes: str | None = None
    proforma_quotation_id: int | None = None
    invoice_allocations: list[PaymentInvoiceAllocationCreate] = Field(default_factory=list)

    @field_validator("voucher_type")
    @classmethod
    def validate_voucher_type(cls, value: str) -> str:
        if value not in PAYMENT_VOUCHER_TYPES:
            raise ValueError("voucher_type must be 'receipt', 'payment' or 'opening_balance'")
        return value

    @model_validator(mode="after")
    @classmethod
    def validate_amount(cls, values: "PaymentCreate") -> "PaymentCreate":
        if values.voucher_type == "opening_balance":
            if _stored_amount(values.amount) == 0:
                raise ValueError("amount must be non-zero for opening_balance")
            return values

        if _stored_amount(values.amount) <= 0:
            raise ValueError("amount must be greater than 0")
        return values


class PaymentOut(BaseModel):
    id: int
    ledger_id: int | None = None
    ledger_name: str | None = None
    voucher_type: str
    amount: float
    account_id: int | None = None
    account_display_name: str | None = None
    account_type: str | None = None
    date: datetime
    payment_number: str | None = None
    mode: str | None = None
    reference: str | None = None
    notes: str | None = None
    proforma_quotation_id: int | None = None
    financial_year_id: Optional[int] = None
    status: str = "active"
    warnings: List[str] = []
    created_by: int
    created_at: datetime
    invoice_allocations: list[PaymentInvoiceAllocationOut] = Field(default_factory=list)

    class Config:
        from_attributes = True
