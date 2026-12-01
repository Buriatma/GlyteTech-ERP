from sqlalchemy import Column, DateTime, ForeignKey, Integer, JSON, Numeric, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB

from src.db.base import Base


class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    ledger_id = Column(Integer, nullable=True, index=True)
    po_number = Column(String(32), nullable=False, index=True)
    supplier_name = Column(String(160), nullable=False)
    supplier_phone = Column(String(40), nullable=True)
    expected_date = Column(String(32), nullable=True)
    notes = Column(Text, nullable=True)
    items_json = Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False, default=list)
    total_amount = Column(Numeric(12, 2), nullable=False, default=0)
    status = Column(String(32), nullable=False, default="draft", index=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
