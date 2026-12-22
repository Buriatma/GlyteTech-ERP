from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, Integer, String, Text

from src.db.base import Base


def _utcnow():
    return datetime.now(timezone.utc)


class PlatformDbShard(Base):
    __tablename__ = "platform_db_shards"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    database_url_enc = Column(Text, nullable=False)
    is_active = Column(Boolean, nullable=False, default=True)
    max_tenants = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
