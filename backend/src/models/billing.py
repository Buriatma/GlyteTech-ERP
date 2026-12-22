from datetime import datetime, timezone

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String

from src.db.base import Base


def _utcnow():
    return datetime.now(timezone.utc)


class SubscriptionOrder(Base):
    __tablename__ = "subscription_orders"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    provider = Column(String(24), nullable=False, default="razorpay")
    provider_order_id = Column(String(120), nullable=True, index=True)
    provider_payment_id = Column(String(120), nullable=True, index=True)
    plan_tier = Column(String(32), nullable=False)
    billing_cycle = Column(String(20), nullable=False, default="monthly")
    amount_paise = Column(Integer, nullable=False, default=0)
    gst_amount_paise = Column(Integer, nullable=False, default=0)
    currency = Column(String(10), nullable=False, default="INR")
    status = Column(String(24), nullable=False, default="created", index=True)
    paid_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
