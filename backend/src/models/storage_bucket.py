from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, Integer, String, Text

from src.db.base import Base


def _utcnow():
    return datetime.now(timezone.utc)


class PlatformStorageBucket(Base):
    __tablename__ = "platform_storage_buckets"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    provider = Column(String(24), nullable=False, default="r2")  # r2 | b2 | s3
    endpoint_url = Column(String(500), nullable=False)
    bucket_name = Column(String(160), nullable=False)
    access_key_enc = Column(Text, nullable=False)
    secret_key_enc = Column(Text, nullable=False)
    region = Column(String(64), nullable=False, default="auto")
    is_active = Column(Boolean, nullable=False, default=True)
    max_mb = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
