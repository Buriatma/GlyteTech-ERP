import enum
from sqlalchemy import Boolean, Column, Date, DateTime, Integer, JSON, String, Enum, ForeignKey, Text, func, text
from src.db.base import Base


class UserRole(str, enum.Enum):
    admin = "admin"
    manager = "manager"
    staff = "staff"
    viewer = "viewer"


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    full_name = Column(String, nullable=False)
    phone_number = Column(String(40), nullable=True)
    birthday = Column(Date, nullable=True)
    address = Column(Text, nullable=True)
    avatar_data = Column(Text, nullable=True)
    # Nullable for accounts that only ever signed in with Google.
    hashed_password = Column(String, nullable=True)
    role = Column(Enum(UserRole), default=UserRole.staff, nullable=False)
    permissions = Column(JSON, nullable=True)
    # Platform-level SaaS team role ('super_admin', 'sales', 'support') & overrides.
    platform_role = Column(String(32), nullable=True)
    platform_permissions = Column(JSON, nullable=True)
    active_company_id = Column(Integer, ForeignKey("company_profiles.id"), nullable=True, index=True)
    # NULL until the address is proven. Only shared hosting refuses sign-in on it;
    # every user that existed before signup was added is backfilled as verified.
    email_verified_at = Column(DateTime(timezone=True), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    # Refresh tokens issued before this stop working. Set by a password reset and
    # when Google sign-in drops a password nobody proved: the moments someone
    # else may be holding a session.
    sessions_valid_after = Column(DateTime(timezone=True), nullable=True)
    # NULL until the user answers the first-invoice walkthrough, then "completed",
    # "skipped" or "not_needed". See the PUT /auth/me/first-invoice-tour route.
    first_invoice_tour_status = Column(String(20), nullable=True)
    first_invoice_tour_finished_at = Column(DateTime(timezone=True), nullable=True)
    totp_secret_enc = Column(Text, nullable=True)
    totp_enabled = Column(Boolean, nullable=False, default=False, server_default=text("false"))

    @property
    def has_password(self) -> bool:
        return bool(self.hashed_password)

    @property
    def email_verified(self) -> bool:
        return self.email_verified_at is not None
