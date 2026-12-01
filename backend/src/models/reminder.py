from datetime import date, datetime
from sqlalchemy import Boolean, Column, Date, DateTime, ForeignKey, Integer, Numeric, String, Text
from src.db.base import Base


class AmcContract(Base):
    __tablename__ = "amc_contracts"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    ledger_id = Column(Integer, ForeignKey("buyers.id", ondelete="SET NULL"), nullable=True)
    customer_name = Column(String(255), nullable=False)
    customer_phone = Column(String(50), nullable=True)
    customer_email = Column(String(255), nullable=True)
    contract_title = Column(String(255), nullable=False)
    amount = Column(Numeric(12, 2), nullable=False, default=0)
    billing_cycle = Column(String(30), nullable=False, default="yearly")
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False, index=True)
    status = Column(String(30), nullable=False, default="active")
    auto_remind = Column(Boolean, nullable=False, default=True)
    notes = Column(Text, nullable=True)
    next_visit_date = Column(Date, nullable=True, index=True)
    next_visit_time = Column(String(10), nullable=True)
    visit_frequency = Column(String(30), nullable=False, default="none", server_default="none")
    visit_notes = Column(Text, nullable=True)
    last_visit_at = Column(Date, nullable=True)
    last_reminded_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class ReminderSettings(Base):
    __tablename__ = "reminder_settings"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, unique=True)
    enabled = Column(Boolean, nullable=False, default=True)
    email_enabled = Column(Boolean, nullable=False, default=True)
    whatsapp_enabled = Column(Boolean, nullable=False, default=True)
    overdue_repeat_days = Column(Integer, nullable=False, default=3)
    amc_days_before = Column(Integer, nullable=False, default=15)
    daily_run_time = Column(String(10), nullable=False, default="09:00")
    whatsapp_webhook_url = Column(Text, nullable=True)
    whatsapp_api_token = Column(Text, nullable=True)
    last_run_at = Column(DateTime, nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class ReminderLog(Base):
    __tablename__ = "reminder_logs"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    reminder_type = Column(String(30), nullable=False)  # overdue_invoice | amc_renewal
    channel = Column(String(20), nullable=False)  # email | whatsapp
    reference_id = Column(Integer, nullable=False)
    reference_label = Column(String(255), nullable=False)
    recipient_name = Column(String(255), nullable=False)
    recipient_contact = Column(String(255), nullable=True)
    amount = Column(Numeric(12, 2), nullable=False, default=0)
    due_date = Column(Date, nullable=True)
    status = Column(String(30), nullable=False)  # sent | whatsapp_ready | failed
    detail = Column(Text, nullable=True)
    whatsapp_url = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
