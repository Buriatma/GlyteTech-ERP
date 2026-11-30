from sqlalchemy import Column, DateTime, ForeignKey, Integer, Numeric, String, Text, func

from src.db.base import Base


class JournalEntry(Base):
    __tablename__ = "journal_entries"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    voucher_number = Column(String(32), nullable=False, index=True)
    entry_type = Column(String(24), nullable=False, default="journal")
    entry_date = Column(String(32), nullable=False)
    debit_account = Column(String(120), nullable=False)
    credit_account = Column(String(120), nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    narration = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
