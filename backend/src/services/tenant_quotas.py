"""Plan expiry and usage quota enforcement for SaaS tenants."""

from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from src.models.company import CompanyProfile
from src.models.company_membership import CompanyMembership
from src.models.invoice import Invoice
from src.services.gst_tax_service import india_today

GRACE_PERIOD_DAYS = 3


def plan_expiry_state(company: CompanyProfile) -> tuple[str, int]:
    """Return ('active' | 'grace' | 'expired', days_left_in_grace)."""
    expires_at = getattr(company, "plan_expires_at", None)
    if expires_at is None:
        return "active", 0
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    now = datetime.now(timezone.utc)
    if expires_at >= now:
        return "active", 0
    grace_end = expires_at + timedelta(days=GRACE_PERIOD_DAYS)
    if now <= grace_end:
        days_left = max(1, (grace_end - now).days + 1)
        return "grace", days_left
    return "expired", 0


def check_plan_active(company: CompanyProfile) -> None:
    """Raise 402 if the tenant's subscription plan is past the 3-day grace period."""
    state, _ = plan_expiry_state(company)
    if state == "expired":
        raise HTTPException(
            status_code=402,
            detail=(
                "Your subscription plan has expired (3-day grace period ended). "
                "Read-only access and CSV/PDF exports remain unlocked — renew in Settings -> Plan & Billing."
            ),
        )


def check_invoice_quota(db: Session, company: CompanyProfile) -> None:
    """Enforce monthly invoice quota when ``max_invoices_per_month`` is set."""
    check_plan_active(company)
    limit = getattr(company, "max_invoices_per_month", None)
    if limit is None:
        return
    month_start = india_today().replace(day=1)
    used = (
        db.query(func.count(Invoice.id))
        .filter(Invoice.company_id == company.id, Invoice.invoice_date >= month_start)
        .scalar()
        or 0
    )
    if int(used) >= int(limit):
        raise HTTPException(
            status_code=402,
            detail=(
                f"Monthly invoice limit ({limit}) reached for your {company.plan_tier or 'free'} plan. "
                "Upgrade your plan to create more invoices."
            ),
        )


def check_user_quota(db: Session, company: CompanyProfile) -> None:
    """Enforce active team member quota when ``max_users`` is set."""
    check_plan_active(company)
    limit = getattr(company, "max_users", None)
    if limit is None:
        return
    used = (
        db.query(func.count(CompanyMembership.id))
        .filter(CompanyMembership.company_id == company.id, CompanyMembership.is_active.is_(True))
        .scalar()
        or 0
    )
    if int(used) >= int(limit):
        raise HTTPException(
            status_code=402,
            detail=(
                f"Team member limit ({limit}) reached for your {company.plan_tier or 'free'} plan. "
                "Upgrade your plan to invite more users."
            ),
        )


FEATURE_FLAG_KEYS: tuple[str, ...] = (
    "bom",
    "job_sheets",
    "whatsapp_bot",
    "mcp_ai",
    "byo_db",
    "marketplace",
    "eway_bill",
)

PLAN_DEFAULT_FEATURES: dict[str, dict[str, bool]] = {
    "free": {
        "bom": False,
        "job_sheets": False,
        "whatsapp_bot": False,
        "mcp_ai": False,
        "byo_db": False,
        "marketplace": True,
        "eway_bill": True,
    },
    "pro": {
        "bom": True,
        "job_sheets": True,
        "whatsapp_bot": True,
        "mcp_ai": False,
        "byo_db": False,
        "marketplace": True,
        "eway_bill": True,
    },
    "enterprise": {
        "bom": True,
        "job_sheets": True,
        "whatsapp_bot": True,
        "mcp_ai": True,
        "byo_db": True,
        "marketplace": True,
        "eway_bill": True,
    },
}


def effective_features_for(company: CompanyProfile) -> dict[str, bool]:
    tier = (getattr(company, "plan_tier", None) or "free").lower()
    base = dict(PLAN_DEFAULT_FEATURES.get(tier, PLAN_DEFAULT_FEATURES["free"]))
    overrides = getattr(company, "feature_flags", None) or {}
    if isinstance(overrides, dict):
        for key in FEATURE_FLAG_KEYS:
            if key in overrides and isinstance(overrides[key], bool):
                base[key] = overrides[key]
    return base
