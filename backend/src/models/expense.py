from sqlalchemy import Column, DateTime, ForeignKey, Integer, Numeric, String, Text, func

from src.db.base import Base


class Expense(Base):
    __tablename__ = "expenses"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    category = Column(String(64), nullable=False, default="Other")
    description = Column(Text, nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    expense_date = Column(String(32), nullable=False)
    payment_mode = Column(String(32), nullable=False, default="Cash")
    reference_no = Column(String(64), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
