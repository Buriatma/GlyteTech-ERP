from sqlalchemy import Column, DateTime, ForeignKey, Integer, JSON, Numeric, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB

from src.db.base import Base


class JobSheet(Base):
    __tablename__ = "job_sheets"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    ledger_id = Column(Integer, nullable=True, index=True)
    job_number = Column(String(32), nullable=False, index=True)
    customer_name = Column(String(160), nullable=False)
    customer_phone = Column(String(40), nullable=True)
    device_type = Column(String(48), nullable=False, default="Laptop")
    brand_model = Column(String(160), nullable=False)
    serial_number = Column(String(100), nullable=True)
    device_pin_password = Column(String(120), nullable=True)
    accessories = Column(String(240), nullable=True)
    reported_issue = Column(Text, nullable=False)
    diagnosis_notes = Column(Text, nullable=True)
    items_json = Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False, default=list)
    estimated_cost = Column(Numeric(12, 2), nullable=False, default=0)
    advance_paid = Column(Numeric(12, 2), nullable=False, default=0)
    technician_name = Column(String(120), nullable=True)
    technician_commission = Column(Numeric(12, 2), nullable=False, default=0)
    status = Column(String(32), nullable=False, default="received", index=True)
    promised_date = Column(String(32), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
