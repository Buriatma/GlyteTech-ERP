"""Company access and role resolution through per-company memberships."""

from sqlalchemy import false, or_
from sqlalchemy.orm import Session

from src.core.config import settings
from src.models.company import CompanyProfile
from src.models.company_membership import CompanyMembership
from src.models.user import User, UserRole


def accessible_company_ids(db: Session, user: User) -> set[int]:
    """The ids of the companies ``user`` may reach."""
    rows = (
        db.query(CompanyMembership.company_id)
        .filter(CompanyMembership.user_id == user.id, CompanyMembership.is_active.is_(True))
        .all()
    )
    return {company_id for (company_id,) in rows}


def can_access_company(db: Session, user: User, company_id: int) -> bool:
    """Whether ``user`` may reach ``company_id``.

    Membership is scoped in both shared and single tenant deployments.
    """
    membership = _membership(db, user, company_id)
    return membership is not None and membership.is_active


def company_role(db: Session, user: User, company_id: int) -> UserRole | None:
    """The role ``user`` acts with inside ``company_id``; ``None`` means no access."""
    membership = _membership(db, user, company_id)
    return membership.role if membership and membership.is_active else None


def first_accessible_company(db: Session, user: User) -> CompanyProfile | None:
    """The oldest active company membership, used when no selection is stored.

    Their oldest membership, so the answer is stable across logins. Never "the
    first company in the database" -- that is someone else's company.
    """
    return (
        db.query(CompanyProfile)
        .join(CompanyMembership, CompanyMembership.company_id == CompanyProfile.id)
        .filter(CompanyMembership.user_id == user.id, CompanyMembership.is_active.is_(True))
        .order_by(CompanyMembership.id.asc())
        .first()
    )


def legacy_default_company(db: Session) -> CompanyProfile | None:
    """"The" company, for single-tenant setup callers that were handed none.

    A single-tenant database is one customer's, so its lowest-id company is a
    safe default. In shared hosting it is a stranger's: return None and let the
    caller fail rather than read or write another tenant's data.
    """
    if settings.is_shared_hosting:
        return None
    return db.query(CompanyProfile).order_by(CompanyProfile.id.asc()).first()


def admin_company_count(db: Session, user: User) -> int:
    """How many companies ``user`` administers -- what MAX_COMPANIES_PER_USER caps."""
    return (
        db.query(CompanyMembership)
        .filter(
            CompanyMembership.user_id == user.id,
            CompanyMembership.role == UserRole.admin,
            CompanyMembership.is_active.is_(True),
        )
        .count()
    )


def company_scope(column, company_id: int | None):
    """Filter clause restricting ``column`` (a ``company_id`` column) to one company.

    Single tenant keeps the historical ``company_id = :id OR company_id IS NULL``:
    rows written before company scoping existed carry NULL and still belong to
    the deployment's one owner. In shared hosting a NULL row belongs to nobody,
    so it is never shown -- and with no company at all, nothing matches.
    """
    if settings.is_shared_hosting:
        if company_id is None:
            return false()
        return column == company_id
    return or_(column == company_id, column.is_(None))


PLATFORM_ROLE_PERMISSIONS: dict[str, set[str]] = {
    "super_admin": {
        "overview",
        "tenants:read",
        "tenants:create",
        "tenants:plan",
        "tenants:suspend",
        "tenants:templates",
        "tenants:byodb",
        "users:read",
        "users:toggle",
        "mail",
        "platform_settings",
        "audit_logs",
        "team",
    },
    "sales": {
        "overview",
        "tenants:read",
        "tenants:create",
        "tenants:plan",
    },
    "support": {
        "overview",
        "tenants:read",
        "tenants:suspend",
        "users:read",
        "users:toggle",
        "audit_logs",
    },
}


def is_platform_admin(user: User) -> bool:
    """Whether ``user`` operates the deployment itself, not just a company in it.

    In shared hosting, requires a verified email and either membership in
    PLATFORM_ADMIN_EMAILS or an explicit ``platform_role == 'super_admin'``.
    """
    if settings.is_shared_hosting and getattr(user, "email_verified_at", None) is None:
        return False
    allowlist = {
        email.strip().lower()
        for email in (settings.PLATFORM_ADMIN_EMAILS or "").split(",")
        if email.strip()
    }
    if bool(user.email) and user.email.strip().lower() in allowlist:
        return True
    return getattr(user, "platform_role", None) == "super_admin"


def platform_role_for(user: User) -> str | None:
    """Return 'super_admin', 'sales', 'support', or None for ``user``."""
    if is_platform_admin(user):
        return "super_admin"
    if settings.is_shared_hosting and getattr(user, "email_verified_at", None) is None:
        return None
    role = getattr(user, "platform_role", None)
    if role in ("sales", "support"):
        return role
    if not settings.is_shared_hosting and user.role == UserRole.admin:
        return "super_admin"
    return None


def platform_permissions_for(user: User) -> list[str]:
    role = platform_role_for(user)
    if role is None:
        return []
    perms = set(PLATFORM_ROLE_PERMISSIONS.get(role, set()))
    custom = getattr(user, "platform_permissions", None)
    if isinstance(custom, list):
        perms.update(str(p) for p in custom if isinstance(p, str))
    return sorted(perms)


def has_platform_permission(user: User, perm: str) -> bool:
    return perm in platform_permissions_for(user)


def add_membership(
    db: Session,
    user: User,
    company: CompanyProfile,
    role: UserRole,
) -> CompanyMembership:
    """Make ``user`` a member of ``company`` with ``role``.

    Idempotent: an existing membership is given the requested role rather than
    duplicated. Flushes but does not commit, so it joins the caller's transaction
    (e.g. creating a company and its first admin together).
    """
    membership = _membership(db, user, company.id)
    if membership is None:
        membership = CompanyMembership(user_id=user.id, company_id=company.id, role=role)
        db.add(membership)
    else:
        membership.role = role
        membership.is_active = True
    db.flush()
    return membership


def _membership(db: Session, user: User, company_id: int) -> CompanyMembership | None:
    return (
        db.query(CompanyMembership)
        .filter(
            CompanyMembership.user_id == user.id,
            CompanyMembership.company_id == company_id,
        )
        .first()
    )
