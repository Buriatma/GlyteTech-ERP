"""Platform Super Admin routes for multi-tenant SaaS, sales, and support management."""

from datetime import datetime, timedelta, timezone
import secrets
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, or_, text
from sqlalchemy.orm import Session

from src.api.deps import get_db, require_platform_permission
from src.core.config import settings
from src.core.security import decrypt_value, encrypt_value, get_password_hash
from src.models.audit_log import AuditLog
from src.models.company import CompanyProfile
from src.models.company_membership import CompanyMembership
from src.models.branch import CompanyBranch
from src.models.db_shard import PlatformDbShard
from src.models.global_settings import GlobalSettings
from src.models.storage_bucket import PlatformStorageBucket
from src.models.invoice import Invoice
from src.models.user import User, UserRole
from src.services import byo_db, platform_mail
from src.services.company_access import add_membership, has_platform_permission, is_platform_admin, platform_role_for
from src.services.company_accounts import seed_default_cash_account
from src.services.gst_tax_service import india_today
from src.services.mail import _build_message

router = APIRouter()


class TenantSummary(BaseModel):
    id: int
    name: str
    gst: str | None = None
    email: str | None = None
    phone_number: str | None = None
    owner_email: str | None = None
    member_count: int = 0
    invoice_count: int = 0
    plan_tier: str = "free"
    plan_expires_at: datetime | None = None
    max_users: int | None = None
    max_invoices_per_month: int | None = None
    allow_glytetech_templates: bool = False
    db_mode: str = "shared"
    has_custom_db: bool = False
    db_last_checked_at: datetime | None = None
    feature_flags: dict[str, bool] = Field(default_factory=dict)
    effective_features: dict[str, bool] = Field(default_factory=dict)
    support_access_until: datetime | None = None
    support_access_scope: str | None = None
    is_suspended: bool = False
    suspended_reason: str | None = None
    created_at: datetime | None = None


class TenantListResponse(BaseModel):
    items: list[TenantSummary]
    total: int


class TenantCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    address: str = Field(min_length=2, max_length=500)
    gst: str | None = Field(default=None, max_length=20)
    phone_number: str | None = Field(default=None, max_length=40)
    owner_name: str = Field(min_length=2, max_length=120)
    owner_email: EmailStr
    owner_password: str | None = Field(default=None, min_length=6, max_length=128)
    plan_tier: Literal["free", "pro", "enterprise"] = "free"
    plan_expires_at: datetime | None = None
    max_users: int | None = Field(default=None, ge=1, le=10000)
    max_invoices_per_month: int | None = Field(default=None, ge=1, le=1000000)
    allow_glytetech_templates: bool = False


class TenantUpdateRequest(BaseModel):
    plan_tier: Literal["free", "pro", "enterprise"] | None = None
    plan_expires_at: datetime | None = None
    max_users: int | None = Field(default=None, ge=1, le=10000)
    max_invoices_per_month: int | None = Field(default=None, ge=1, le=1000000)
    allow_glytetech_templates: bool | None = None
    feature_flags: dict[str, bool] | None = None
    is_suspended: bool | None = None
    suspended_reason: str | None = Field(default=None, max_length=255)


class PlatformOverviewResponse(BaseModel):
    total_tenants: int
    active_tenants: int
    suspended_tenants: int
    total_users: int
    verified_users: int
    total_invoices: int
    invoices_this_month: int
    total_invoice_value: float = 0.0
    open_tickets: int = 0
    plan_counts: dict[str, int] = Field(default_factory=dict)
    expiring_soon_count: int = 0
    expiring_tenants: list[TenantSummary] = Field(default_factory=list)
    system_health: dict[str, object] = Field(default_factory=dict)
    db_and_storage: dict[str, object] = Field(default_factory=dict)
    recent_audit_logs: list[dict[str, object]] = Field(default_factory=list)
    recent_tenants: list[TenantSummary]


class PlatformUserSummary(BaseModel):
    id: int
    email: str
    full_name: str
    is_active: bool
    email_verified: bool
    is_platform_admin: bool
    platform_role: str | None = None
    company_count: int
    created_at: datetime | None = None


class PlatformUserListResponse(BaseModel):
    items: list[PlatformUserSummary]
    total: int


class PlatformUserUpdateRequest(BaseModel):
    is_active: bool


class PlatformTeamMember(BaseModel):
    id: int
    email: str
    full_name: str
    platform_role: Literal["super_admin", "sales", "support"]
    is_active: bool
    email_verified: bool


class PlatformTeamAssignRequest(BaseModel):
    email: EmailStr
    full_name: str | None = Field(default=None, max_length=120)
    password: str | None = Field(default=None, min_length=6, max_length=128)
    platform_role: Literal["super_admin", "sales", "support"]


class PlatformAuditLogEntry(BaseModel):
    id: int
    actor_email: str | None = None
    action: str
    entity_type: str
    entity_id: int | None = None
    summary: str
    changes: dict = Field(default_factory=dict)
    created_at: datetime


class PlatformAuditLogResponse(BaseModel):
    items: list[PlatformAuditLogEntry]
    total: int


class PlatformMailStatusResponse(BaseModel):
    configured: bool
    source: Literal["database", "env", "none"] = "none"
    host: str | None = None
    port: int | None = None
    username: str | None = None
    from_email: str | None = None
    from_name: str | None = None
    use_tls: bool = True


class PlatformMailConfigRequest(BaseModel):
    host: str = Field(min_length=2, max_length=255)
    port: int = Field(default=587, ge=1, le=65535)
    username: str | None = Field(default=None, max_length=255)
    password: str | None = Field(default=None, max_length=255)
    from_email: EmailStr
    from_name: str = Field(default="GlyteTech-ERP", min_length=1, max_length=255)
    use_tls: bool = True


class PlatformMailTestRequest(BaseModel):
    to_email: EmailStr


def _build_tenant_summaries(db: Session, companies: list[CompanyProfile]) -> list[TenantSummary]:
    if not companies:
        return []
    company_ids = [c.id for c in companies]

    member_counts = dict(
        db.query(CompanyMembership.company_id, func.count(CompanyMembership.id))
        .filter(
            CompanyMembership.company_id.in_(company_ids),
            CompanyMembership.is_active.is_(True),
        )
        .group_by(CompanyMembership.company_id)
        .all()
    )

    invoice_counts = dict(
        db.query(Invoice.company_id, func.count(Invoice.id))
        .filter(Invoice.company_id.in_(company_ids))
        .group_by(Invoice.company_id)
        .all()
    )

    owner_rows = (
        db.query(CompanyMembership.company_id, User.email)
        .join(User, User.id == CompanyMembership.user_id)
        .filter(
            CompanyMembership.company_id.in_(company_ids),
            CompanyMembership.is_active.is_(True),
            CompanyMembership.role == UserRole.admin,
        )
        .order_by(CompanyMembership.id.asc())
        .all()
    )
    owner_emails: dict[int, str] = {}
    for cid, email in owner_rows:
        owner_emails.setdefault(cid, email)

    return [
        TenantSummary(
            id=c.id,
            name=c.name,
            gst=c.gst,
            email=c.email,
            phone_number=c.phone_number,
            owner_email=owner_emails.get(c.id),
            member_count=int(member_counts.get(c.id, 0)),
            invoice_count=int(invoice_counts.get(c.id, 0)),
            plan_tier=c.plan_tier or "free",
            plan_expires_at=c.plan_expires_at,
            max_users=c.max_users,
            max_invoices_per_month=c.max_invoices_per_month,
            allow_glytetech_templates=bool(getattr(c, "allow_glytetech_templates", False)),
            db_mode=getattr(c, "db_mode", None) or "shared",
            has_custom_db=bool(getattr(c, "custom_database_url_enc", None)),
            db_last_checked_at=getattr(c, "db_last_checked_at", None),
            feature_flags=dict(getattr(c, "feature_flags", None) or {}),
            effective_features=__import__("src.services.tenant_quotas", fromlist=["effective_features_for"]).effective_features_for(c),
            support_access_until=getattr(c, "support_access_until", None),
            support_access_scope=getattr(c, "support_access_scope", None),
            is_suspended=bool(c.is_suspended),
            suspended_reason=c.suspended_reason,
            created_at=c.created_at,
        )
        for c in companies
    ]


@router.get("/overview", response_model=PlatformOverviewResponse)
def get_platform_overview(
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("overview")),
):
    total_tenants = db.query(func.count(CompanyProfile.id)).scalar() or 0
    suspended_tenants = (
        db.query(func.count(CompanyProfile.id))
        .filter(CompanyProfile.is_suspended.is_(True))
        .scalar()
        or 0
    )
    total_users = db.query(func.count(User.id)).scalar() or 0
    verified_users = (
        db.query(func.count(User.id))
        .filter(User.email_verified_at.isnot(None))
        .scalar()
        or 0
    )
    total_invoices = db.query(func.count(Invoice.id)).scalar() or 0
    month_start = india_today().replace(day=1)
    invoices_this_month = (
        db.query(func.count(Invoice.id))
        .filter(Invoice.invoice_date >= month_start)
        .scalar()
        or 0
    )
    recent_companies = (
        db.query(CompanyProfile)
        .order_by(CompanyProfile.id.desc())
        .limit(5)
        .all()
    )
    plan_rows = (
        db.query(CompanyProfile.plan_tier, func.count(CompanyProfile.id))
        .group_by(CompanyProfile.plan_tier)
        .all()
    )
    plan_counts = {"free": 0, "pro": 0, "enterprise": 0}
    for tier, cnt in plan_rows:
        key = (tier or "free").lower()
        plan_counts[key] = int(cnt)

    now = datetime.now(timezone.utc)
    soon = now + timedelta(days=7)
    expiring_companies = (
        db.query(CompanyProfile)
        .filter(
            CompanyProfile.plan_expires_at.isnot(None),
            CompanyProfile.plan_expires_at <= soon,
        )
        .order_by(CompanyProfile.plan_expires_at.asc())
        .limit(10)
        .all()
    )

    db_ok = False
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False

    gs = db.query(GlobalSettings).filter(GlobalSettings.id == 1).first()
    mail_cfg = platform_mail.get_effective_smtp_config(db)

    from src.models.support_ticket import SupportTicket
    total_invoice_value = float(db.query(func.coalesce(func.sum(Invoice.total_amount), 0)).scalar() or 0)
    open_tickets = int(
        db.query(func.count(SupportTicket.id))
        .filter(SupportTicket.status.in_(["open", "in_progress"]))
        .scalar()
        or 0
    )
    all_comp_modes = db.query(CompanyProfile.db_mode, CompanyProfile.storage_mode).all()
    byo_db_tenants = sum(1 for dm, _ in all_comp_modes if (dm or "shared") == "byo")
    byo_storage_tenants = sum(1 for _, sm in all_comp_modes if (sm or "platform") == "byo")
    shard_count = db.query(func.count(PlatformDbShard.id)).scalar() or 0
    bucket_count = db.query(func.count(PlatformStorageBucket.id)).scalar() or 0

    recent_logs = (
        db.query(AuditLog)
        .order_by(AuditLog.id.desc())
        .limit(8)
        .all()
    )
    recent_audit_logs = [
        {
            "id": l.id,
            "action": l.action,
            "entity_type": l.entity_type,
            "entity_id": l.entity_id,
            "summary": l.summary,
            "created_at": l.created_at.isoformat() if l.created_at else None,
        }
        for l in recent_logs
    ]

    return PlatformOverviewResponse(
        total_tenants=int(total_tenants),
        active_tenants=int(total_tenants - suspended_tenants),
        suspended_tenants=int(suspended_tenants),
        total_users=int(total_users),
        verified_users=int(verified_users),
        total_invoices=int(total_invoices),
        invoices_this_month=int(invoices_this_month),
        total_invoice_value=round(total_invoice_value, 2),
        open_tickets=open_tickets,
        plan_counts=plan_counts,
        expiring_soon_count=len(expiring_companies),
        expiring_tenants=_build_tenant_summaries(db, expiring_companies),
        system_health={
            "database_ok": db_ok,
            "mail_configured": mail_cfg.configured,
            "mail_source": mail_cfg.source,
            "mcp_enabled": bool(settings.MCP_ENABLED),
            "maintenance_mode": bool(gs.maintenance_mode) if gs else False,
            "announcement_enabled": bool(gs.announcement_enabled) if gs else False,
            "redis_configured": bool((getattr(settings, "REDIS_URL", None) or "").strip()),
            "whatsapp_configured": bool((getattr(settings, "WHATSAPP_GATEWAY_URL", None) or "").strip()),
        },
        db_and_storage={
            "shard_count": int(shard_count),
            "storage_bucket_count": int(bucket_count),
            "byo_db_tenants": byo_db_tenants,
            "byo_storage_tenants": byo_storage_tenants,
        },
        recent_audit_logs=recent_audit_logs,
        recent_tenants=_build_tenant_summaries(db, recent_companies),
    )


@router.get("/tenants", response_model=TenantListResponse)
def list_tenants(
    q: str | None = Query(default=None),
    status: Literal["all", "active", "suspended"] = Query(default="all"),
    plan: Literal["all", "free", "pro", "enterprise"] = Query(default="all"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("tenants:read")),
):
    query = db.query(CompanyProfile)
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            or_(
                CompanyProfile.name.ilike(like),
                CompanyProfile.gst.ilike(like),
                CompanyProfile.email.ilike(like),
            )
        )
    if status == "active":
        query = query.filter(CompanyProfile.is_suspended.is_(False))
    elif status == "suspended":
        query = query.filter(CompanyProfile.is_suspended.is_(True))
    if plan != "all":
        query = query.filter(CompanyProfile.plan_tier == plan)

    total = query.count()
    companies = (
        query.order_by(CompanyProfile.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return TenantListResponse(items=_build_tenant_summaries(db, companies), total=total)


@router.post("/tenants", response_model=TenantSummary, status_code=201)
def create_tenant_manually(
    payload: TenantCreateRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:create")),
):
    normalized_email = str(payload.owner_email).strip().lower()
    owner = db.query(User).filter(User.email == normalized_email).first()
    created_new_user = False
    if owner is None:
        raw_pw = payload.owner_password or secrets.token_urlsafe(12)
        owner = User(
            email=normalized_email,
            full_name=payload.owner_name.strip(),
            hashed_password=get_password_hash(raw_pw),
            role=UserRole.staff,
            email_verified_at=datetime.now(timezone.utc),
            is_active=True,
        )
        db.add(owner)
        db.flush()
        created_new_user = True
    elif not owner.is_active:
        raise HTTPException(status_code=400, detail="Owner user account is disabled. Enable it before assigning a business.")

    allow_glyte = bool(payload.allow_glytetech_templates) if has_platform_permission(operator, "tenants:templates") else False
    company = CompanyProfile(
        name=payload.name.strip(),
        address=payload.address.strip(),
        gst=payload.gst.strip().upper() if payload.gst else None,
        phone_number=payload.phone_number.strip() if payload.phone_number else None,
        email=normalized_email,
        plan_tier=payload.plan_tier,
        plan_expires_at=payload.plan_expires_at,
        max_users=payload.max_users,
        max_invoices_per_month=payload.max_invoices_per_month,
        allow_glytetech_templates=allow_glyte,
    )
    db.add(company)
    db.flush()

    add_membership(db, owner, company, UserRole.admin)
    if owner.active_company_id is None:
        owner.active_company_id = company.id
    seed_default_cash_account(db, company, created_by=owner.id)
    try:
        byo_db.assign_least_loaded_shard(db, company, user=owner)
    except Exception:
        pass

    db.add(
        AuditLog(
            company_id=company.id,
            actor_user_id=operator.id,
            action="create",
            entity_type="tenant",
            entity_id=company.id,
            summary=f"Created business {company.name} ({company.plan_tier}) for {normalized_email}",
            changes={
                "plan_tier": company.plan_tier,
                "owner_email": normalized_email,
                "created_new_user": created_new_user,
            },
        )
    )
    db.commit()
    db.refresh(company)
    return _build_tenant_summaries(db, [company])[0]


@router.patch("/tenants/{company_id}", response_model=TenantSummary)
def update_tenant(
    company_id: int,
    payload: TenantUpdateRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:read")),
):
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if company is None:
        raise HTTPException(status_code=404, detail="Tenant company not found")

    data = payload.model_dump(exclude_unset=True)
    if any(k in data for k in ("plan_tier", "plan_expires_at", "max_users", "max_invoices_per_month")):
        if not has_platform_permission(operator, "tenants:plan"):
            raise HTTPException(status_code=403, detail="Your platform role cannot modify plans or quotas")
    if any(k in data for k in ("is_suspended", "suspended_reason")):
        if not has_platform_permission(operator, "tenants:suspend"):
            raise HTTPException(status_code=403, detail="Your platform role cannot suspend or reactivate tenants")
    if "allow_glytetech_templates" in data and not has_platform_permission(operator, "tenants:templates"):
        raise HTTPException(status_code=403, detail="Your platform role cannot manage GlyteTech template access")

    changes: dict[str, object] = {}
    for field, value in data.items():
        if getattr(company, field) != value:
            changes[field] = value.isoformat() if isinstance(value, datetime) else value
            setattr(company, field, value)

    if data.get("is_suspended") is False and "suspended_reason" not in data:
        company.suspended_reason = None

    if changes:
        db.add(
            AuditLog(
                company_id=company.id,
                actor_user_id=operator.id,
                action="update",
                entity_type="tenant",
                entity_id=company.id,
                summary=f"Updated tenant {company.name}",
                changes=changes,
            )
        )
    db.commit()
    db.refresh(company)
    return _build_tenant_summaries(db, [company])[0]


class TenantByoDbRequest(BaseModel):
    db_mode: Literal["shared", "byo"]
    database_url: str | None = Field(default=None, max_length=1000)


class TenantByoDbTestRequest(BaseModel):
    database_url: str | None = Field(default=None, max_length=1000)


class PlatformBroadcastSettings(BaseModel):
    announcement_enabled: bool = False
    announcement_message: str | None = Field(default=None, max_length=500)
    announcement_level: Literal["info", "warning", "success"] = "info"
    maintenance_mode: bool = False
    maintenance_message: str | None = Field(default=None, max_length=255)


class UserSetPasswordRequest(BaseModel):
    new_password: str = Field(min_length=6, max_length=128)


@router.put("/tenants/{company_id}/database", response_model=TenantSummary)
def update_tenant_database(
    company_id: int,
    payload: TenantByoDbRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if company is None:
        raise HTTPException(status_code=404, detail="Tenant company not found")

    if payload.db_mode == "shared":
        company.db_mode = "shared"
        company.custom_database_url_enc = None
        company.db_last_checked_at = None
    else:
        if payload.database_url and payload.database_url.strip():
            try:
                normalized = byo_db.validate_database_url(payload.database_url)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            company.custom_database_url_enc = encrypt_value(normalized)
        elif not company.custom_database_url_enc:
            raise HTTPException(status_code=400, detail="Provide a PostgreSQL / Neon / Supabase URL for BYO mode.")
        company.db_mode = "byo"

    db.add(
        AuditLog(
            company_id=company.id,
            actor_user_id=operator.id,
            action="update",
            entity_type="byo_db",
            entity_id=company.id,
            summary=f"Set database mode={company.db_mode} for {company.name}",
            changes={"db_mode": company.db_mode},
        )
    )
    db.commit()
    db.refresh(company)
    return _build_tenant_summaries(db, [company])[0]


@router.post("/tenants/{company_id}/database/test")
def test_tenant_database(
    company_id: int,
    payload: TenantByoDbTestRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if company is None:
        raise HTTPException(status_code=404, detail="Tenant company not found")

    if payload.database_url and payload.database_url.strip():
        raw_url = payload.database_url.strip()
    elif company.custom_database_url_enc:
        raw_url = decrypt_value(company.custom_database_url_enc)
    else:
        raise HTTPException(status_code=400, detail="Provide or save a custom database URL first.")

    try:
        result = byo_db.test_database_connection(raw_url)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Connection test failed: {exc}") from exc

    company.db_last_checked_at = datetime.now(timezone.utc)
    db.commit()
    return result


@router.post("/tenants/{company_id}/database/init-schema")
def init_tenant_database_schema(
    company_id: int,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if company is None:
        raise HTTPException(status_code=404, detail="Tenant company not found")
    if not company.custom_database_url_enc:
        raise HTTPException(status_code=400, detail="Save a custom database URL first.")

    raw_url = decrypt_value(company.custom_database_url_enc)
    try:
        result = byo_db.initialize_byo_schema(raw_url, company=company)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Schema initialization failed: {exc}") from exc

    company.db_last_checked_at = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            company_id=company.id,
            actor_user_id=operator.id,
            action="update",
            entity_type="byo_db",
            entity_id=company.id,
            summary=f"Initialized BYO schema ({result['tables']} tables) for {company.name}",
            changes={"tables": result["tables"]},
        )
    )
    db.commit()
    return result


@router.get("/platform-settings", response_model=PlatformBroadcastSettings)
def get_platform_broadcast_settings(
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("platform_settings")),
):
    gs = db.query(GlobalSettings).filter(GlobalSettings.id == 1).first()
    if gs is None:
        return PlatformBroadcastSettings()
    return PlatformBroadcastSettings(
        announcement_enabled=bool(gs.announcement_enabled),
        announcement_message=gs.announcement_message,
        announcement_level=(gs.announcement_level or "info"),  # type: ignore[arg-type]
        maintenance_mode=bool(gs.maintenance_mode),
        maintenance_message=gs.maintenance_message,
    )


@router.put("/platform-settings", response_model=PlatformBroadcastSettings)
def update_platform_broadcast_settings(
    payload: PlatformBroadcastSettings,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("platform_settings")),
):
    gs = db.query(GlobalSettings).filter(GlobalSettings.id == 1).first()
    if gs is None:
        gs = GlobalSettings(id=1, max_companies=1)
        db.add(gs)

    gs.announcement_enabled = payload.announcement_enabled
    gs.announcement_message = payload.announcement_message.strip() if payload.announcement_message else None
    gs.announcement_level = payload.announcement_level
    gs.maintenance_mode = payload.maintenance_mode
    gs.maintenance_message = payload.maintenance_message.strip() if payload.maintenance_message else None

    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="update",
            entity_type="platform_settings",
            entity_id=1,
            summary=f"Updated platform settings (maintenance={gs.maintenance_mode}, banner={gs.announcement_enabled})",
            changes={
                "maintenance_mode": gs.maintenance_mode,
                "announcement_enabled": gs.announcement_enabled,
            },
        )
    )
    db.commit()
    return payload


@router.post("/users/{user_id}/force-logout")
def force_logout_user(
    user_id: int,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("users:toggle")),
):
    target = db.query(User).filter(User.id == user_id).first()
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")
    target.sessions_valid_after = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="update",
            entity_type="platform_user",
            entity_id=target.id,
            summary=f"Forced session logout for {target.email}",
            changes={"force_logout": True},
        )
    )
    db.commit()
    return {"ok": True}



@router.post("/users/{user_id}/set-password")
def set_user_temp_password(
    user_id: int,
    payload: UserSetPasswordRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("users:toggle")),
):
    target = db.query(User).filter(User.id == user_id).first()
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")
    if is_platform_admin(target) and target.id != operator.id:
        raise HTTPException(status_code=403, detail="Cannot reset another platform admin's password")
    target.hashed_password = get_password_hash(payload.new_password)
    target.sessions_valid_after = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="update",
            entity_type="platform_user",
            entity_id=target.id,
            summary=f"Set temporary password for {target.email}",
            changes={"password_reset": True},
        )
    )
    db.commit()
    return {"ok": True}



@router.get("/team", response_model=list[PlatformTeamMember])
def list_platform_team(
    _: User = Depends(require_platform_permission("team")),
    db: Session = Depends(get_db),
):
    users = (
        db.query(User)
        .filter(User.platform_role.isnot(None))
        .order_by(User.id.asc())
        .all()
    )
    members: list[PlatformTeamMember] = []
    for u in users:
        role = platform_role_for(u)
        if not role:
            continue
        members.append(
            PlatformTeamMember(
                id=u.id,
                email=u.email,
                full_name=u.full_name,
                platform_role=role,  # type: ignore[arg-type]
                is_active=bool(u.is_active),
                email_verified=bool(u.email_verified),
            )
        )
    return members


@router.post("/team", response_model=PlatformTeamMember)
def assign_platform_team_member(
    payload: PlatformTeamAssignRequest,
    operator: User = Depends(require_platform_permission("team")),
    db: Session = Depends(get_db),
):
    normalized_email = payload.email.strip().lower()
    user = db.query(User).filter(func.lower(User.email) == normalized_email).first()
    if user is None:
        if not payload.password:
            raise HTTPException(
                status_code=400,
                detail="Password is required when creating a new platform team user.",
            )
        user = User(
            email=normalized_email,
            full_name=(payload.full_name or normalized_email.split("@")[0]).strip(),
            hashed_password=get_password_hash(payload.password),
            role=UserRole.admin,
            is_active=True,
            email_verified_at=datetime.now(timezone.utc),
            platform_role=payload.platform_role,
        )
        db.add(user)
        db.flush()
    else:
        if payload.full_name:
            user.full_name = payload.full_name.strip()
        if payload.password:
            user.hashed_password = get_password_hash(payload.password)
        user.platform_role = payload.platform_role
        user.is_active = True

    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="update",
            entity_type="platform_team",
            entity_id=user.id,
            summary=f"Assigned platform role {payload.platform_role} to {user.email}",
            changes={"platform_role": payload.platform_role},
        )
    )
    db.commit()
    db.refresh(user)
    return PlatformTeamMember(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        platform_role=payload.platform_role,
        is_active=bool(user.is_active),
        email_verified=bool(user.email_verified),
    )


@router.delete("/team/{user_id}")
def revoke_platform_team_member(
    user_id: int,
    operator: User = Depends(require_platform_permission("team")),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Platform team member not found")
    if user.id == operator.id:
        raise HTTPException(status_code=400, detail="You cannot revoke your own platform role")
    previous_role = user.platform_role
    user.platform_role = None
    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="delete",
            entity_type="platform_team",
            entity_id=user.id,
            summary=f"Revoked platform role from {user.email}",
            changes={"previous_role": previous_role},
        )
    )
    db.commit()
    return {"ok": True}


class PlatformTeamUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    platform_role: Literal["super_admin", "sales", "support"] | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=6, max_length=128)


@router.patch("/team/{user_id}", response_model=PlatformTeamMember)
def update_platform_team_member(
    user_id: int,
    payload: PlatformTeamUpdateRequest,
    operator: User = Depends(require_platform_permission("team")),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Platform team member not found")
    changes: dict = {}
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
        changes["full_name"] = user.full_name
    if payload.platform_role is not None:
        user.platform_role = payload.platform_role
        changes["platform_role"] = payload.platform_role
    if payload.is_active is not None:
        if user.id == operator.id and not payload.is_active:
            raise HTTPException(status_code=400, detail="You cannot deactivate your own account")
        user.is_active = payload.is_active
        changes["is_active"] = payload.is_active
    if payload.password:
        user.hashed_password = get_password_hash(payload.password)
        changes["password_reset"] = True
    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="update",
            entity_type="platform_team",
            entity_id=user.id,
            summary=f"Updated platform team member {user.email}",
            changes=changes,
        )
    )
    db.commit()
    db.refresh(user)
    role = platform_role_for(user) or "support"
    return PlatformTeamMember(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        platform_role=role,  # type: ignore[arg-type]
        is_active=bool(user.is_active),
        email_verified=bool(user.email_verified),
    )


@router.get("/audit-logs", response_model=PlatformAuditLogResponse)
def list_platform_audit_logs(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("audit_logs")),
):
    query = db.query(AuditLog).filter(
        AuditLog.entity_type.in_(["tenant", "platform_user", "platform_team", "platform_mail", "byo_db", "platform_settings"])
    )
    total = query.count()
    logs = query.order_by(AuditLog.id.desc()).offset(offset).limit(limit).all()
    actor_ids = {l.actor_user_id for l in logs if l.actor_user_id is not None}
    actor_emails: dict[int, str] = {}
    if actor_ids:
        actor_emails = dict(
            db.query(User.id, User.email).filter(User.id.in_(actor_ids)).all()
        )
    items = [
        PlatformAuditLogEntry(
            id=l.id,
            actor_email=actor_emails.get(l.actor_user_id) if l.actor_user_id else None,
            action=l.action,
            entity_type=l.entity_type,
            entity_id=l.entity_id,
            summary=l.summary,
            changes=l.changes or {},
            created_at=l.created_at,
        )
        for l in logs
    ]
    return PlatformAuditLogResponse(items=items, total=total)


@router.get("/mail-status", response_model=PlatformMailStatusResponse)
def get_platform_mail_status(
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("mail")),
):
    cfg = platform_mail.get_effective_smtp_config(db)
    return PlatformMailStatusResponse(
        configured=cfg.configured,
        source=cfg.source,  # type: ignore[arg-type]
        host=cfg.host,
        port=cfg.port if cfg.configured else None,
        username=cfg.username,
        from_email=cfg.from_email,
        from_name=cfg.from_name if cfg.configured else None,
        use_tls=cfg.use_tls,
    )


@router.put("/mail-config", response_model=PlatformMailStatusResponse)
def save_platform_mail_config(
    payload: PlatformMailConfigRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("mail")),
):
    row = db.query(GlobalSettings).filter(GlobalSettings.id == 1).first()
    if row is None:
        row = GlobalSettings(id=1, max_companies=1)
        db.add(row)

    row.platform_smtp_host = payload.host.strip()
    row.platform_smtp_port = payload.port
    row.platform_smtp_username = payload.username.strip() if payload.username else None
    if payload.password:
        row.platform_smtp_password_enc = encrypt_value(payload.password)
    row.platform_smtp_from_email = str(payload.from_email).strip()
    row.platform_smtp_from_name = payload.from_name.strip()
    row.platform_smtp_use_starttls = payload.use_tls

    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="update",
            entity_type="platform_mail",
            entity_id=1,
            summary=f"Updated global SMTP server ({row.platform_smtp_host}:{row.platform_smtp_port})",
            changes={"host": row.platform_smtp_host, "port": row.platform_smtp_port, "from_email": row.platform_smtp_from_email},
        )
    )
    db.commit()
    return get_platform_mail_status(db, operator)


@router.delete("/mail-config")
def clear_platform_mail_config(
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("mail")),
):
    row = db.query(GlobalSettings).filter(GlobalSettings.id == 1).first()
    if row is not None:
        row.platform_smtp_host = None
        row.platform_smtp_port = None
        row.platform_smtp_username = None
        row.platform_smtp_password_enc = None
        row.platform_smtp_from_email = None
        row.platform_smtp_from_name = None
        row.platform_smtp_use_starttls = None
        db.add(
            AuditLog(
                company_id=None,
                actor_user_id=operator.id,
                action="delete",
                entity_type="platform_mail",
                entity_id=1,
                summary="Cleared database global SMTP override",
                changes={},
            )
        )
        db.commit()
    return {"ok": True}



@router.post("/mail-test")
def send_platform_test_email(
    payload: PlatformMailTestRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("mail")),
):
    cfg = platform_mail.get_effective_smtp_config(db)
    if not cfg.configured:
        raise HTTPException(
            status_code=400,
            detail="Platform SMTP is not configured. Save an SMTP server first.",
        )
    msg = _build_message(
        to=str(payload.to_email),
        subject="GlyteTech-ERP Platform SMTP Test",
        html_body="<p>Your global platform SMTP relay is configured and working.</p>",
        from_email=cfg.from_email or "",
        from_name=cfg.from_name,
    )
    try:
        platform_mail._deliver(msg)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"SMTP delivery failed: {exc}") from exc

    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="create",
            entity_type="platform_mail",
            entity_id=None,
            summary=f"Sent platform test email to {payload.to_email}",
            changes={"to_email": str(payload.to_email)},
        )
    )
    db.commit()
    return {"ok": True, "to_email": str(payload.to_email)}


class PlatformTicketUpdateRequest(BaseModel):
    status: Literal["open", "in_progress", "waiting_user", "resolved", "closed"] | None = None
    priority: Literal["low", "normal", "high", "urgent"] | None = None
    assigned_to_user_id: int | None = None


class PlatformTicketReplyRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    status: Literal["in_progress", "waiting_user", "resolved"] | None = "waiting_user"


@router.get("/tickets")
def list_platform_tickets(
    status: str | None = Query(default=None),
    priority: str | None = Query(default=None),
    q: str | None = Query(default=None),
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("tenants:read")),
):
    from src.api.routes.support_tickets import _serialize_ticket
    from src.models.support_ticket import SupportTicket

    query = db.query(SupportTicket)
    if status and status != "all":
        query = query.filter(SupportTicket.status == status)
    if priority and priority != "all":
        query = query.filter(SupportTicket.priority == priority)
    if q and q.strip():
        query = query.filter(SupportTicket.subject.ilike(f"%{q.strip()}%"))

    tickets = query.order_by(SupportTicket.updated_at.desc()).limit(100).all()
    return {"items": [_serialize_ticket(db, t) for t in tickets]}


@router.get("/tickets/{ticket_id}")
def get_platform_ticket(
    ticket_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("tenants:read")),
):
    from src.api.routes.support_tickets import _serialize_ticket
    from src.models.support_ticket import SupportTicket

    ticket = db.query(SupportTicket).filter(SupportTicket.id == ticket_id).first()
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found")
    return _serialize_ticket(db, ticket, include_messages=True)


@router.patch("/tickets/{ticket_id}")
def update_platform_ticket(
    ticket_id: int,
    payload: PlatformTicketUpdateRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:read")),
):
    from src.api.routes.support_tickets import _serialize_ticket
    from src.models.support_ticket import SupportTicket

    ticket = db.query(SupportTicket).filter(SupportTicket.id == ticket_id).first()
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found")

    changes: dict[str, object] = {}
    if payload.status is not None:
        ticket.status = payload.status
        changes["status"] = payload.status
        if payload.status in ("resolved", "closed"):
            ticket.resolved_at = datetime.now(timezone.utc)
    if payload.priority is not None:
        ticket.priority = payload.priority
        changes["priority"] = payload.priority
    if payload.assigned_to_user_id is not None:
        ticket.assigned_to_user_id = payload.assigned_to_user_id
        changes["assigned_to_user_id"] = payload.assigned_to_user_id

    ticket.updated_at = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            company_id=ticket.company_id,
            actor_user_id=operator.id,
            action="update",
            entity_type="support_ticket",
            entity_id=ticket.id,
            summary=f"Updated support ticket #{ticket.id} ({ticket.status})",
            changes=changes,
        )
    )
    db.commit()
    db.refresh(ticket)
    return _serialize_ticket(db, ticket, include_messages=True)


@router.post("/tickets/{ticket_id}/reply")
def reply_platform_ticket(
    ticket_id: int,
    payload: PlatformTicketReplyRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:read")),
):
    from src.api.routes.support_tickets import _serialize_ticket
    from src.models.support_ticket import SupportTicket, SupportTicketMessage

    ticket = db.query(SupportTicket).filter(SupportTicket.id == ticket_id).first()
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found")

    db.add(
        SupportTicketMessage(
            ticket_id=ticket.id,
            sender_user_id=operator.id,
            sender_type="platform",
            message=payload.message.strip(),
        )
    )
    if payload.status:
        ticket.status = payload.status
        if payload.status == "resolved":
            ticket.resolved_at = datetime.now(timezone.utc)
    if ticket.assigned_to_user_id is None:
        ticket.assigned_to_user_id = operator.id
    ticket.updated_at = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            company_id=ticket.company_id,
            actor_user_id=operator.id,
            action="create",
            entity_type="support_ticket",
            entity_id=ticket.id,
            summary=f"Replied to support ticket #{ticket.id}",
            changes={"status": ticket.status},
        )
    )
    db.commit()
    db.refresh(ticket)
    return _serialize_ticket(db, ticket, include_messages=True)


@router.post("/tenants/{company_id}/impersonate")
def impersonate_tenant(
    company_id: int,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:read")),
):
    from src.core.security import create_access_token

    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if company is None:
        raise HTTPException(status_code=404, detail="Tenant company not found")

    until = getattr(company, "support_access_until", None)
    if until and until.tzinfo is None:
        until = until.replace(tzinfo=timezone.utc)
    if until is None or until <= datetime.now(timezone.utc):
        raise HTTPException(
            status_code=403,
            detail="Tenant has not granted active support access. Ask the business admin to enable Support Access in Settings -> Help & Support.",
        )

    owner_membership = (
        db.query(CompanyMembership)
        .filter(
            CompanyMembership.company_id == company.id,
            CompanyMembership.role == UserRole.admin,
            CompanyMembership.is_active.is_(True),
        )
        .order_by(CompanyMembership.id.asc())
        .first()
    )
    owner = (
        db.query(User).filter(User.id == owner_membership.user_id).first()
        if owner_membership
        else None
    )
    if owner is None:
        raise HTTPException(status_code=400, detail="No active company admin found for this tenant")

    scope = getattr(company, "support_access_scope", None) or "read_only"
    token = create_access_token(
        subject=owner.email,
        expires_delta=timedelta(minutes=30),
        extra_claims={
            "impersonated_by": operator.email,
            "impersonated_company_id": company.id,
            "support_scope": scope,
        },
    )
    db.add(
        AuditLog(
            company_id=company.id,
            actor_user_id=operator.id,
            action="create",
            entity_type="support_impersonation",
            entity_id=company.id,
            summary=f"Started 30-min Support View ({scope}) for {company.name}",
            changes={"impersonated_by": operator.email, "scope": scope},
        )
    )
    db.commit()
    return {
        "access_token": token,
        "token_type": "bearer",
        "company_id": company.id,
        "company_name": company.name,
        "support_scope": scope,
        "expires_in_minutes": 30,
    }


@router.get("/billing/orders")
def list_platform_billing_orders(
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("overview")),
):
    from src.models.billing import SubscriptionOrder

    orders = db.query(SubscriptionOrder).order_by(SubscriptionOrder.created_at.desc()).limit(100).all()
    company_ids = {o.company_id for o in orders}
    companies = (
        {c.id: c.name for c in db.query(CompanyProfile).filter(CompanyProfile.id.in_(company_ids)).all()}
        if company_ids
        else {}
    )
    total_revenue_paise = sum(o.amount_paise for o in orders if o.status == "paid")
    return {
        "total_revenue_paise": total_revenue_paise,
        "paid_count": sum(1 for o in orders if o.status == "paid"),
        "items": [
            {
                "id": o.id,
                "company_id": o.company_id,
                "company_name": companies.get(o.company_id, f"Company #{o.company_id}"),
                "provider": o.provider,
                "provider_order_id": o.provider_order_id,
                "provider_payment_id": o.provider_payment_id,
                "plan_tier": o.plan_tier,
                "billing_cycle": o.billing_cycle,
                "amount_paise": o.amount_paise,
                "currency": o.currency,
                "status": o.status,
                "paid_at": o.paid_at,
                "created_at": o.created_at,
            }
            for o in orders
        ],
    }


def _whatsapp_headers() -> dict[str, str]:
    secret = (settings.WHATSAPP_GATEWAY_SECRET or "").strip()
    return {"x-gateway-secret": secret} if secret else {}


@router.get("/whatsapp/status")
def get_whatsapp_gateway_status(
    _: User = Depends(require_platform_permission("platform_settings")),
):
    base = (settings.WHATSAPP_GATEWAY_URL or "").strip().rstrip("/")
    if not base:
        return {"configured": False, "connected": False, "state": "not_configured"}
    import httpx
    try:
        resp = httpx.get(f"{base}/status", headers=_whatsapp_headers(), timeout=5.0)
        if resp.status_code >= 400:
            return {"configured": True, "connected": False, "state": "error", "error": resp.text}
        data = resp.json()
        return {"configured": True, **data}
    except Exception as exc:
        return {"configured": True, "connected": False, "state": "unreachable", "error": str(exc)}


@router.post("/whatsapp/connect")
def connect_whatsapp_gateway(
    _: User = Depends(require_platform_permission("platform_settings")),
):
    base = (settings.WHATSAPP_GATEWAY_URL or "").strip().rstrip("/")
    if not base:
        raise HTTPException(status_code=400, detail="WHATSAPP_GATEWAY_URL is not configured")
    import httpx
    try:
        resp = httpx.post(f"{base}/connect", headers=_whatsapp_headers(), timeout=10.0)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"WhatsApp gateway unreachable: {exc}") from exc
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=resp.text)
    return {"configured": True, **resp.json()}


@router.post("/whatsapp/disconnect")
def disconnect_whatsapp_gateway(
    _: User = Depends(require_platform_permission("platform_settings")),
):
    base = (settings.WHATSAPP_GATEWAY_URL or "").strip().rstrip("/")
    if not base:
        raise HTTPException(status_code=400, detail="WHATSAPP_GATEWAY_URL is not configured")
    import httpx
    resp = httpx.post(f"{base}/disconnect", headers=_whatsapp_headers(), timeout=5.0)
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=resp.text)
    return resp.json()


class WhatsAppTestRequest(BaseModel):
    to: str = Field(min_length=8, max_length=25)
    message: str = Field(min_length=1, max_length=1000)


@router.post("/whatsapp/test")
def send_whatsapp_gateway_test(
    payload: WhatsAppTestRequest,
    _: User = Depends(require_platform_permission("platform_settings")),
):
    base = (settings.WHATSAPP_GATEWAY_URL or "").strip().rstrip("/")
    if not base:
        raise HTTPException(status_code=400, detail="WHATSAPP_GATEWAY_URL is not configured")
    import httpx
    resp = httpx.post(
        f"{base}/send",
        headers=_whatsapp_headers(),
        json={"to": payload.to, "message": payload.message},
        timeout=10.0,
    )
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=resp.text)
    return resp.json()


class ShardCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    database_url: str = Field(min_length=10, max_length=1000)
    max_tenants: int | None = Field(default=None, ge=1, le=100000)


@router.get("/shards")
def list_platform_shards(
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("tenants:byodb")),
):
    from src.models.db_shard import PlatformDbShard

    shards = db.query(PlatformDbShard).order_by(PlatformDbShard.id.asc()).all()
    companies = (
        db.query(CompanyProfile.custom_database_url_enc)
        .filter(CompanyProfile.db_mode.in_(("byo", "shard")))
        .all()
    )
    enc_urls = [c[0] for c in companies if c[0]]
    return {
        "items": [
            {
                "id": s.id,
                "name": s.name,
                "is_active": bool(s.is_active),
                "max_tenants": s.max_tenants,
                "assigned_tenants": enc_urls.count(s.database_url_enc),
                "created_at": s.created_at,
            }
            for s in shards
        ]
    }


@router.post("/shards")
def create_platform_shard(
    payload: ShardCreateRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    from src.models.db_shard import PlatformDbShard

    try:
        clean_url = byo_db.validate_database_url(payload.database_url)
        byo_db.test_database_connection(clean_url)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Shard connection failed: {exc}") from exc

    shard = PlatformDbShard(
        name=payload.name.strip(),
        database_url_enc=encrypt_value(clean_url),
        is_active=True,
        max_tenants=payload.max_tenants,
    )
    db.add(shard)
    db.flush()
    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="create",
            entity_type="db_shard",
            entity_id=shard.id,
            summary=f"Registered Neon shard '{shard.name}'",
            changes={"max_tenants": shard.max_tenants},
        )
    )
    db.commit()
    db.refresh(shard)
    return {
        "id": shard.id,
        "name": shard.name,
        "is_active": bool(shard.is_active),
        "max_tenants": shard.max_tenants,
        "assigned_tenants": 0,
        "created_at": shard.created_at,
    }


@router.delete("/shards/{shard_id}")
def delete_platform_shard(
    shard_id: int,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    from src.models.db_shard import PlatformDbShard

    shard = db.query(PlatformDbShard).filter(PlatformDbShard.id == shard_id).first()
    if shard is None:
        raise HTTPException(status_code=404, detail="Shard not found")
    db.delete(shard)
    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="delete",
            entity_type="db_shard",
            entity_id=shard_id,
            summary=f"Removed Neon shard '{shard.name}'",
            changes={},
        )
    )
    db.commit()
    return {"ok": True}



@router.post("/shards/{shard_id}/assign/{company_id}", response_model=TenantSummary)
def assign_company_to_shard(
    shard_id: int,
    company_id: int,
    migrate_data: bool = Query(default=True),
    clean_source: bool = Query(default=False),
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    from src.models.db_shard import PlatformDbShard

    shard = db.query(PlatformDbShard).filter(PlatformDbShard.id == shard_id).first()
    if shard is None:
        raise HTTPException(status_code=404, detail="Shard not found")
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if company is None:
        raise HTTPException(status_code=404, detail="Tenant company not found")

    if shard.max_tenants is not None:
        assigned_count = (
            db.query(func.count(CompanyProfile.id))
            .filter(
                CompanyProfile.custom_database_url_enc == shard.database_url_enc,
                CompanyProfile.id != company.id,
            )
            .scalar()
            or 0
        )
        if assigned_count >= shard.max_tenants:
            raise HTTPException(
                status_code=400,
                detail=f"Shard '{shard.name}' is at capacity ({assigned_count}/{shard.max_tenants}).",
            )

    raw_url = decrypt_value(shard.database_url_enc)
    migration_stats: dict[str, int] = {"copied": 0, "cleaned": 0}
    try:
        if migrate_data:
            migration_stats = byo_db.migrate_and_clean_company_db(
                db, company, raw_url, clean_source=clean_source
            )
        else:
            byo_db.initialize_byo_schema(raw_url, company=company)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Shard schema/data migration failed: {exc}") from exc

    company.db_mode = "shard"
    company.custom_database_url_enc = shard.database_url_enc
    company.db_last_checked_at = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            company_id=company.id,
            actor_user_id=operator.id,
            action="update",
            entity_type="db_shard",
            entity_id=company.id,
            summary=f"Assigned {company.name} to Neon shard '{shard.name}' (copied={migration_stats['copied']}, cleaned={migration_stats['cleaned']})",
            changes={"shard_id": shard.id, "shard_name": shard.name, **migration_stats},
        )
    )
    db.commit()
    db.refresh(company)
    return _build_tenant_summaries(db, [company])[0]


@router.post("/tenants/{company_id}/database/revert-shared", response_model=TenantSummary)
def revert_tenant_to_shared_db(
    company_id: int,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    """Switch a tenant back to the shared control-plane PostgreSQL database."""
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if company is None:
        raise HTTPException(status_code=404, detail="Tenant company not found")

    prev_mode = company.db_mode
    company.db_mode = "shared"
    company.custom_database_url_enc = None
    company.db_last_checked_at = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            company_id=company.id,
            actor_user_id=operator.id,
            action="update",
            entity_type="db_shard",
            entity_id=company.id,
            summary=f"Reverted {company.name} from {prev_mode} back to shared control-plane DB",
            changes={"previous_mode": prev_mode, "new_mode": "shared"},
        )
    )
    db.commit()
    db.refresh(company)
    return _build_tenant_summaries(db, [company])[0]


@router.post("/tenants/{company_id}/database/run-migrations")
def run_tenant_db_migrations(
    company_id: int,
    migrate_data: bool = Query(default=True),
    clean_source: bool = Query(default=False),
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    """Run full schema migrations (and optional data sync) on a tenant's configured BYO/shard DB."""
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if company is None:
        raise HTTPException(status_code=404, detail="Tenant company not found")
    if not company.custom_database_url_enc:
        raise HTTPException(status_code=400, detail="Tenant is using the shared control-plane DB; no BYO/shard URL set.")

    raw_url = decrypt_value(company.custom_database_url_enc)
    try:
        if migrate_data:
            stats = byo_db.migrate_and_clean_company_db(db, company, raw_url, clean_source=clean_source)
        else:
            schema_res = byo_db.initialize_byo_schema(raw_url, company=company)
            stats = {"copied": 0, "cleaned": 0, **schema_res}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Migration failed: {exc}") from exc

    company.db_last_checked_at = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            company_id=company.id,
            actor_user_id=operator.id,
            action="update",
            entity_type="db_migration",
            entity_id=company.id,
            summary=f"Ran full DB migration for {company.name}",
            changes=stats,
        )
    )
    db.commit()
    return {"ok": True, "company_id": company.id, **stats}


@router.post("/shards/rebalance-shared")
def rebalance_shared_tenants_to_shards(
    clean_source: bool = Query(default=False),
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    """Auto-balance control-plane ('shared') tenants across active Shared DB Shards with full migration."""
    shards = db.query(PlatformDbShard).filter(PlatformDbShard.is_active.is_(True)).order_by(PlatformDbShard.id.asc()).all()
    if not shards:
        raise HTTPException(status_code=400, detail="Register at least one active Shared DB Shard first.")

    shared_tenants = (
        db.query(CompanyProfile)
        .filter(CompanyProfile.db_mode == "shared")
        .order_by(CompanyProfile.id.asc())
        .all()
    )
    if not shared_tenants:
        return {"ok": True, "moved": 0, "results": []}

    assigned_urls = [
        row[0]
        for row in db.query(CompanyProfile.custom_database_url_enc)
        .filter(CompanyProfile.db_mode.in_(("byo", "shard")))
        .all()
        if row[0]
    ]

    moved = 0
    results: list[dict[str, object]] = []
    for comp in shared_tenants:
        best_shard = None
        best_count = None
        for s in shards:
            cnt = assigned_urls.count(s.database_url_enc)
            if s.max_tenants is not None and cnt >= s.max_tenants:
                continue
            if best_count is None or cnt < best_count:
                best_shard = s
                best_count = cnt
        if best_shard is None:
            results.append({"company_id": comp.id, "name": comp.name, "status": "skipped_pool_full"})
            continue

        raw_url = decrypt_value(best_shard.database_url_enc)
        try:
            stats = byo_db.migrate_and_clean_company_db(db, comp, raw_url, clean_source=clean_source)
            comp.db_mode = "shard"
            comp.custom_database_url_enc = best_shard.database_url_enc
            comp.db_last_checked_at = datetime.now(timezone.utc)
            assigned_urls.append(best_shard.database_url_enc)
            moved += 1
            results.append(
                {
                    "company_id": comp.id,
                    "name": comp.name,
                    "shard_id": best_shard.id,
                    "shard_name": best_shard.name,
                    "status": "migrated",
                    **stats,
                }
            )
        except Exception as exc:
            results.append({"company_id": comp.id, "name": comp.name, "status": "error", "error": str(exc)[:150]})

    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="update",
            entity_type="db_shard",
            entity_id=None,
            summary=f"Auto-balanced {moved} shared tenant(s) across Shared DB Pool",
            changes={"moved": moved, "clean_source": clean_source},
        )
    )
    db.commit()
    return {"ok": True, "moved": moved, "results": results}


@router.post("/shards/migrate-all")
def migrate_all_shards_endpoint(
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    results = byo_db.migrate_all_active_shards(db)
    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="update",
            entity_type="db_shard",
            entity_id=None,
            summary=f"Ran schema migration across {len(results)} active Neon shards",
            changes={"shards": len(results)},
        )
    )
    db.commit()
    return {"results": results}


class StorageBucketCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    provider: Literal["r2", "b2", "s3"] = "r2"
    endpoint_url: str = Field(min_length=8, max_length=500)
    bucket_name: str = Field(min_length=2, max_length=160)
    access_key_id: str = Field(min_length=4, max_length=200)
    secret_access_key: str = Field(min_length=4, max_length=200)
    region: str = "auto"
    max_mb: int | None = Field(default=None, ge=1)


@router.get("/storage-buckets")
def list_platform_storage_buckets(
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("tenants:byodb")),
):
    buckets = db.query(PlatformStorageBucket).order_by(PlatformStorageBucket.id.asc()).all()
    return {
        "items": [
            {
                "id": b.id,
                "name": b.name,
                "provider": b.provider,
                "endpoint_url": b.endpoint_url,
                "bucket_name": b.bucket_name,
                "region": b.region,
                "is_active": bool(b.is_active),
                "max_mb": b.max_mb,
                "created_at": b.created_at,
            }
            for b in buckets
        ]
    }


@router.post("/storage-buckets")
def create_platform_storage_bucket(
    payload: StorageBucketCreateRequest,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    bucket = PlatformStorageBucket(
        name=payload.name.strip(),
        provider=payload.provider,
        endpoint_url=payload.endpoint_url.strip().rstrip("/"),
        bucket_name=payload.bucket_name.strip(),
        access_key_enc=encrypt_value(payload.access_key_id.strip()),
        secret_key_enc=encrypt_value(payload.secret_access_key.strip()),
        region=payload.region.strip() or "auto",
        is_active=True,
        max_mb=payload.max_mb,
    )
    db.add(bucket)
    db.flush()
    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="create",
            entity_type="storage_bucket",
            entity_id=bucket.id,
            summary=f"Added {bucket.provider.upper()} bucket '{bucket.name}' ({bucket.bucket_name})",
            changes={"provider": bucket.provider, "bucket_name": bucket.bucket_name},
        )
    )
    db.commit()
    db.refresh(bucket)
    return {
        "id": bucket.id,
        "name": bucket.name,
        "provider": bucket.provider,
        "endpoint_url": bucket.endpoint_url,
        "bucket_name": bucket.bucket_name,
        "region": bucket.region,
        "is_active": bool(bucket.is_active),
        "max_mb": bucket.max_mb,
        "created_at": bucket.created_at,
    }


@router.delete("/storage-buckets/{bucket_id}")
def delete_platform_storage_bucket(
    bucket_id: int,
    db: Session = Depends(get_db),
    operator: User = Depends(require_platform_permission("tenants:byodb")),
):
    bucket = db.query(PlatformStorageBucket).filter(PlatformStorageBucket.id == bucket_id).first()
    if bucket is None:
        raise HTTPException(status_code=404, detail="Storage bucket not found")
    db.delete(bucket)
    db.add(
        AuditLog(
            company_id=None,
            actor_user_id=operator.id,
            action="delete",
            entity_type="storage_bucket",
            entity_id=bucket_id,
            summary=f"Removed storage bucket '{bucket.name}'",
            changes={},
        )
    )
    db.commit()
    return {"ok": True}


@router.post("/shards/{shard_id}/probe")
def probe_platform_shard(
    shard_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_platform_permission("overview")),
):
    """Live-probe a registered Neon shard for latency, storage size, and connection limits."""
    import time
    from sqlalchemy import create_engine

    shard = db.query(PlatformDbShard).filter(PlatformDbShard.id == shard_id).first()
    if not shard:
        raise HTTPException(status_code=404, detail="Shard not found.")

    raw_url = decrypt_value(shard.database_url_enc)
    if not raw_url:
        raise HTTPException(status_code=400, detail="Shard URL could not be decrypted.")

    t0 = time.perf_counter()
    eng = None
    try:
        eng = create_engine(raw_url, pool_pre_ping=True, connect_args={"connect_timeout": 5})
        with eng.connect() as conn:
            conn.execute(text("SELECT 1"))
            latency_ms = round((time.perf_counter() - t0) * 1000, 1)
            size_bytes = int(conn.execute(text("SELECT pg_database_size(current_database())")).scalar() or 0)
            size_pretty = str(conn.execute(text("SELECT pg_size_pretty(pg_database_size(current_database()))")).scalar() or "0 B")
            max_conn = int(conn.execute(text("SHOW max_connections")).scalar() or 0)
            conn_rows = conn.execute(
                text(
                    "SELECT state, count(*) FROM pg_stat_activity "
                    "WHERE datname = current_database() GROUP BY state"
                )
            ).all()
            active = 0
            idle = 0
            for state, cnt in conn_rows:
                if state == "active":
                    active = int(cnt)
                elif state == "idle":
                    idle = int(cnt)
        return {
            "id": shard.id,
            "name": shard.name,
            "ok": True,
            "latency_ms": latency_ms,
            "db_size_bytes": size_bytes,
            "db_size_pretty": size_pretty,
            "active_connections": active,
            "idle_connections": idle,
            "max_connections": max_conn,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }
    except Exception as exc:
        latency_ms = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "id": shard.id,
            "name": shard.name,
            "ok": False,
            "latency_ms": latency_ms,
            "error": str(exc)[:200],
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }
    finally:
        if eng is not None:
            eng.dispose()


@router.get("/system-health")
def get_system_health(
    _: User = Depends(require_platform_permission("overview")),
    db: Session = Depends(get_db),
):
    import time
    import httpx
    from src.db.session import engine as main_engine

    dialect = db.bind.dialect.name if db.bind is not None else "unknown"
    db_ok = True
    db_version = dialect
    db_size_bytes = 0
    db_size_pretty = "0 B"
    active_connections = 0
    idle_connections = 0
    max_connections = 0
    cache_hit_ratio: float | None = None
    uptime_seconds = 0
    db_latency_ms = 0.0
    top_tables: list[dict] = []

    t0 = time.perf_counter()
    try:
        db.execute(text("SELECT 1"))
        db_latency_ms = round((time.perf_counter() - t0) * 1000, 1)
        if dialect == "postgresql":
            db_version = str(db.execute(text("SELECT version()")).scalar() or "postgresql")[:120]
            db_size_bytes = int(db.execute(text("SELECT pg_database_size(current_database())")).scalar() or 0)
            db_size_pretty = str(
                db.execute(text("SELECT pg_size_pretty(pg_database_size(current_database()))")).scalar() or "0 B"
            )
            max_connections = int(db.execute(text("SHOW max_connections")).scalar() or 0)
            conn_rows = db.execute(
                text(
                    "SELECT state, count(*) FROM pg_stat_activity "
                    "WHERE datname = current_database() GROUP BY state"
                )
            ).all()
            for state, cnt in conn_rows:
                if state == "active":
                    active_connections = int(cnt)
                elif state == "idle":
                    idle_connections = int(cnt)
            hit_row = db.execute(
                text(
                    "SELECT COALESCE(sum(blks_hit), 0), COALESCE(sum(blks_read), 0) "
                    "FROM pg_stat_database WHERE datname = current_database()"
                )
            ).first()
            if hit_row:
                hits = int(hit_row[0] or 0)
                reads = int(hit_row[1] or 0)
                if hits + reads > 0:
                    cache_hit_ratio = round((hits / (hits + reads)) * 100, 2)
            uptime_seconds = int(
                db.execute(text("SELECT EXTRACT(EPOCH FROM (now() - pg_postmaster_start_time()))")).scalar() or 0
            )
            tbl_rows = db.execute(
                text(
                    "SELECT relname, pg_total_relation_size(relid), "
                    "pg_size_pretty(pg_total_relation_size(relid)), n_live_tup "
                    "FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 15"
                )
            ).all()
            top_tables = [
                {
                    "table": r[0],
                    "size_bytes": int(r[1] or 0),
                    "size_pretty": str(r[2] or "0 B"),
                    "row_estimate": int(r[3] or 0),
                    "pct_of_db": round((int(r[1] or 0) / db_size_bytes) * 100, 1) if db_size_bytes > 0 else 0.0,
                }
                for r in tbl_rows
            ]
    except Exception:
        db_ok = False

    pool_obj = getattr(main_engine, "pool", None)
    pool_stats = {
        "size": int(pool_obj.size()) if pool_obj and hasattr(pool_obj, "size") else 0,
        "checked_in": int(pool_obj.checkedin()) if pool_obj and hasattr(pool_obj, "checkedin") else 0,
        "checked_out": int(pool_obj.checkedout()) if pool_obj and hasattr(pool_obj, "checkedout") else 0,
        "overflow": int(pool_obj.overflow()) if pool_obj and hasattr(pool_obj, "overflow") else 0,
    }

    # Tenant DB distribution + Platform Neon Shard Pool & Limits
    all_companies = db.query(CompanyProfile).order_by(CompanyProfile.id.asc()).all()
    mode_counts = {"platform": 0, "shard": 0, "byo": 0, "total": len(all_companies)}
    enc_urls: list[str] = []
    for comp in all_companies:
        m = (comp.db_mode or "platform").lower()
        if m in mode_counts:
            mode_counts[m] += 1
        else:
            mode_counts["platform"] += 1
        if comp.custom_database_url_enc:
            enc_urls.append(comp.custom_database_url_enc)

    shards = db.query(PlatformDbShard).order_by(PlatformDbShard.id.asc()).all()
    shard_by_enc: dict[str, str] = {s.database_url_enc: s.name for s in shards}
    shard_pool = []
    total_capacity = 0
    total_assigned = 0
    active_shards = 0
    unlimited_shards = 0
    for s in shards:
        assigned = enc_urls.count(s.database_url_enc)
        total_assigned += assigned
        if s.is_active:
            active_shards += 1
        if s.max_tenants is None:
            unlimited_shards += 1
            util_pct = None
        else:
            total_capacity += int(s.max_tenants)
            util_pct = round((assigned / s.max_tenants) * 100, 1) if s.max_tenants > 0 else 100.0
        shard_pool.append(
            {
                "id": s.id,
                "name": s.name,
                "is_active": bool(s.is_active),
                "max_tenants": s.max_tenants,
                "assigned_tenants": assigned,
                "utilization_pct": util_pct,
                "created_at": s.created_at.isoformat() if s.created_at else None,
            }
        )

    shard_summary = {
        "total_shards": len(shards),
        "active_shards": active_shards,
        "unlimited_shards": unlimited_shards,
        "total_capacity": total_capacity,
        "total_assigned": total_assigned,
        "utilization_pct": round((total_assigned / total_capacity) * 100, 1) if total_capacity > 0 else None,
    }

    # Storage (R2/B2) Buckets & Usage
    from src.models.product import Product
    storage_buckets_rows = db.query(PlatformStorageBucket).order_by(PlatformStorageBucket.id.asc()).all()
    storage_enc_urls = [c.custom_storage_config_enc for c in all_companies if c.custom_storage_config_enc]
    storage_buckets = []
    storage_capacity = 0
    storage_assigned = 0
    for b in storage_buckets_rows:
        b_assigned = storage_enc_urls.count(b.config_enc)
        storage_assigned += b_assigned
        if b.max_tenants is not None:
            storage_capacity += int(b.max_tenants)
            b_util = round((b_assigned / b.max_tenants) * 100, 1) if b.max_tenants > 0 else 100.0
        else:
            b_util = None
        storage_buckets.append(
            {
                "id": b.id,
                "name": b.name,
                "provider": b.provider,
                "bucket_name": b.bucket_name,
                "is_active": bool(b.is_active),
                "max_tenants": b.max_tenants,
                "assigned_tenants": b_assigned,
                "utilization_pct": b_util,
            }
        )
    storage_summary = {
        "total_buckets": len(storage_buckets_rows),
        "active_buckets": sum(1 for b in storage_buckets_rows if b.is_active),
        "total_capacity": storage_capacity,
        "total_assigned": storage_assigned,
        "platform_tenants": sum(1 for c in all_companies if (c.storage_mode or "platform") == "platform"),
        "byo_tenants": sum(1 for c in all_companies if (c.storage_mode or "platform") == "byo"),
    }

    # Actual Users Summary & Tenant DB/Storage Usage Breakdown
    total_users = db.query(func.count(User.id)).scalar() or 0
    active_users = db.query(func.count(User.id)).filter(User.is_active.is_(True)).scalar() or 0
    verified_users = db.query(func.count(User.id)).filter(User.email_verified_at.isnot(None)).scalar() or 0
    member_counts = dict(
        db.query(CompanyMembership.company_id, func.count(CompanyMembership.id))
        .group_by(CompanyMembership.company_id)
        .all()
    )
    inv_counts = dict(
        db.query(Invoice.company_id, func.count(Invoice.id))
        .group_by(Invoice.company_id)
        .all()
    )
    prod_counts = dict(
        db.query(Product.company_id, func.count(Product.id))
        .group_by(Product.company_id)
        .all()
    )
    tenant_db_users = [
        {
            "id": c.id,
            "name": c.name or f"Company #{c.id}",
            "plan_tier": c.plan_tier or "free",
            "db_mode": c.db_mode or "shared",
            "shard_name": shard_by_enc.get(c.custom_database_url_enc or "", None)
            if (c.db_mode or "shared") in ("byo", "shard")
            else "Control-Plane (Shared)",
            "storage_mode": c.storage_mode or "platform",
            "user_count": int(member_counts.get(c.id, 0)),
            "invoice_count": int(inv_counts.get(c.id, 0)),
            "product_count": int(prod_counts.get(c.id, 0)),
            "last_checked_at": c.db_last_checked_at.isoformat() if c.db_last_checked_at else None,
        }
        for c in all_companies
    ]
    user_summary = {
        "total_users": int(total_users),
        "active_users": int(active_users),
        "verified_users": int(verified_users),
        "total_companies": len(all_companies),
    }

    # Redis probe
    redis_url = (getattr(settings, "REDIS_URL", None) or "").strip()
    redis_status: dict[str, object] = {
        "configured": bool(redis_url),
        "ok": False,
        "mode": "redis" if redis_url else "in_memory_fallback",
        "latency_ms": None,
    }
    if redis_url:
        rt0 = time.perf_counter()
        try:
            import redis as redis_lib  # type: ignore[import-not-found]
            rc = redis_lib.from_url(redis_url, decode_responses=True, socket_timeout=1.5)
            rc.ping()
            redis_status["ok"] = True
            redis_status["latency_ms"] = round((time.perf_counter() - rt0) * 1000, 1)
        except Exception as exc:
            redis_status["error"] = str(exc)[:120]

    # WhatsApp gateway probe
    wa_url = (getattr(settings, "WHATSAPP_GATEWAY_URL", None) or "").strip().rstrip("/")
    wa_status: dict[str, object] = {"configured": bool(wa_url), "ok": False}
    if wa_url:
        try:
            wt0 = time.perf_counter()
            r = httpx.get(f"{wa_url}/health", timeout=2.0)
            wa_status["ok"] = r.status_code < 500
            wa_status["latency_ms"] = round((time.perf_counter() - wt0) * 1000, 1)
        except Exception:
            wa_status["ok"] = False

    gs = db.query(GlobalSettings).first()
    mail_cfg = platform_mail.get_effective_smtp_config(db)
    return {
        "dialect": dialect,
        "db_ok": db_ok,
        "db_version": db_version,
        "db_latency_ms": db_latency_ms,
        "db_size_bytes": db_size_bytes,
        "db_size_pretty": db_size_pretty,
        "active_connections": active_connections,
        "idle_connections": idle_connections,
        "max_connections": max_connections,
        "cache_hit_ratio": cache_hit_ratio,
        "uptime_seconds": uptime_seconds,
        "pool": pool_stats,
        "tenant_db_breakdown": mode_counts,
        "shard_pool": shard_pool,
        "shard_summary": shard_summary,
        "storage_buckets": storage_buckets,
        "storage_summary": storage_summary,
        "tenant_db_users": tenant_db_users,
        "user_summary": user_summary,
        "top_tables": top_tables,
        "neon_metrics": {"configured": False},
        "services": {
            "db": "ok" if db_ok else "down",
            "mail": "configured" if mail_cfg.configured else "unconfigured",
            "mcp": "enabled" if getattr(settings, "MCP_ENABLED", True) else "disabled",
            "maintenance_mode": bool(gs.maintenance_mode) if gs else False,
            "deployment_mode": settings.DEPLOYMENT_MODE,
            "redis": redis_status,
            "whatsapp_gateway": wa_status,
        },
    }
