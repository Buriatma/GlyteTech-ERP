from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator
from src.models.user import UserRole
from src.schemas.auth import NewPassword


PermissionMap = dict[str, dict[str, bool]]


class UserCreate(BaseModel):
    email: EmailStr
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    password: NewPassword | None = None
    role: UserRole = UserRole.staff
    permissions: PermissionMap | None = None


class UserUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    role: UserRole | None = None
    is_active: bool | None = None
    password: NewPassword | None = None
    permissions: PermissionMap | None = None


class UserSelfProfileUpdate(BaseModel):
    full_name: str = Field(min_length=1, max_length=120)
    phone_number: str | None = Field(default=None, max_length=40)
    birthday: date | None = None
    address: str | None = Field(default=None, max_length=1000)
    avatar_data: str | None = Field(default=None, max_length=1_500_000)

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Name cannot be blank")
        return value

    @field_validator("avatar_data")
    @classmethod
    def validate_avatar_data(cls, value: str | None) -> str | None:
        # Keep uploaded profile images to browser-readable raster formats. The UI
        # also resizes uploads; this check protects the API if called directly.
        if value is not None and not value.startswith((
            "data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,"
        )):
            raise ValueError("Profile photo must be a JPEG, PNG, or WebP image")
        return value


class UserOut(BaseModel):
    id: int
    email: EmailStr
    full_name: str
    role: UserRole
    is_active: bool = True
    created_at: datetime | None = None
    active_company_id: int | None = None
    company_id: int | None = None
    company_name: str | None = None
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
    platform_role: str | None = None
    platform_permissions: list[str] = Field(default_factory=list)
    permissions: PermissionMap = Field(default_factory=dict)
    first_invoice_tour_status: str | None = None

    @field_validator("permissions", mode="before")
    @classmethod
    def normalize_permissions(cls, value):
        # Older/global users may not have a permission map. Their effective
        # permissions are resolved from the active company membership in
        # GET /auth/me, so allow the intermediate ORM value to be empty.
        return value if value is not None else {}

    @field_validator("platform_permissions", mode="before")
    @classmethod
    def normalize_platform_permissions(cls, value):
        return value if value is not None else []

    class Config:
        from_attributes = True


class AuthMeOut(UserOut):
    """The signed-in user's own profile, including private personal details."""
    phone_number: str | None = None
    birthday: date | None = None
    address: str | None = None
    avatar_data: str | None = None


class FirstInvoiceTourUpdate(BaseModel):
    status: Literal["completed", "skipped", "not_needed"]


class FirstInvoiceTourOut(BaseModel):
    first_invoice_tour_status: str | None = None
