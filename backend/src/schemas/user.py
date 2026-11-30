from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field
from src.models.user import UserRole
from src.schemas.auth import NewPassword


PermissionMap = dict[str, dict[str, bool]]


class UserCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(..., min_length=1, max_length=120)
    password: NewPassword
    role: UserRole = UserRole.staff
    permissions: PermissionMap | None = None


class UserUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    role: UserRole | None = None
    is_active: bool | None = None
    password: NewPassword | None = None
    permissions: PermissionMap | None = None


class UserOut(BaseModel):
    id: int
    email: EmailStr
    full_name: str
    role: UserRole
    is_active: bool = True
    created_at: datetime | None = None
    active_company_id: int | None = None
    # Read from the User properties of the same names. has_password is False for
    # a Google-only account, which is how the app knows to offer "set a password"
    # rather than "change password".
    has_password: bool = False
    email_verified: bool = False
    # `role` is the account's global role. These two are what the UI should gate
    # on: the role in the active company (a shared-hosting signup is global
    # staff but admin of the company they created), and whether the user runs
    # the deployment itself. Filled in by GET /auth/me, which has the session.
    company_role: UserRole | None = None
    can_manage_platform: bool = False
    permissions: PermissionMap = Field(default_factory=dict)
    first_invoice_tour_status: str | None = None

    class Config:
        from_attributes = True


class FirstInvoiceTourUpdate(BaseModel):
    status: Literal["completed", "skipped", "not_needed"]


class FirstInvoiceTourOut(BaseModel):
    first_invoice_tour_status: str | None = None
