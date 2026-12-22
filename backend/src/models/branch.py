from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text

from src.db.base import Base


def _utcnow():
    return datetime.now(timezone.utc)


class CompanyBranch(Base):
    __tablename__ = "company_branches"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(160), nullable=False)
    code = Column(String(32), nullable=False)
    gstin = Column(String(20), nullable=True)
    address = Column(Text, nullable=True)
    state_code = Column(String(8), nullable=True)
    is_default = Column(Boolean, nullable=False, default=False)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
