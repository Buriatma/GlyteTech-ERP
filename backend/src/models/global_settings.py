from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, Column, DateTime, Integer, String, Text

from src.db.base import Base


class GlobalSettings(Base):
    __tablename__ = "global_settings"

    id = Column(Integer, primary_key=True, default=1)
    max_companies = Column(Integer, nullable=False, default=1)
    platform_smtp_host = Column(String(255), nullable=True)
    platform_smtp_port = Column(Integer, nullable=True)
    platform_smtp_username = Column(String(255), nullable=True)
    platform_smtp_password_enc = Column(String(500), nullable=True)
    platform_smtp_from_email = Column(String(255), nullable=True)
    platform_smtp_from_name = Column(String(255), nullable=True)
    platform_smtp_use_starttls = Column(Boolean, nullable=True)
    announcement_enabled = Column(Boolean, nullable=False, default=False)
    announcement_message = Column(Text, nullable=True)
    announcement_level = Column(String(16), nullable=False, default="info")
    maintenance_mode = Column(Boolean, nullable=False, default=False)
    maintenance_message = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("id = 1", name="ck_global_settings_singleton_id"),
        CheckConstraint("max_companies > 0", name="ck_global_settings_max_companies_positive"),
    )
