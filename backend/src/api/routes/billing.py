"""Tenant SaaS subscription billing, checkout, and Razorpay / Stripe webhook handlers."""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
import httpx
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, get_current_user, get_db, require_company_role
from src.core.config import settings
from src.models.audit_log import AuditLog
from src.models.billing import SubscriptionOrder
from src.models.company import CompanyProfile
from src.models.company_membership import CompanyMembership
from src.models.invoice import Invoice
from src.models.user import User, UserRole
from src.services.gst_tax_service import india_today

router = APIRouter()

PLAN_CATALOG: dict[str, dict[str, object]] = {
    "free": {
        "tier": "free",
        "name": "Free",
        "monthly_inr": 0,
        "yearly_inr": 0,
        "max_users": 1,
        "max_invoices_per_month": 50,
        "features": ["50 invoices / month", "1 user", "GSTR-1 & GSTR-3B export", "1-click data portability"],
    },
    "pro": {
        "tier": "pro",
        "name": "Pro",
        "monthly_inr": 499,
        "yearly_inr": 4999,
        "max_users": 10,
        "max_invoices_per_month": None,
        "features": ["Unlimited invoices", "Up to 10 team users with RBAC", "Repair Job Sheets & BOM", "WhatsApp & Email reminders"],
    },
    "enterprise": {
        "tier": "enterprise",
        "name": "Enterprise",
        "monthly_inr": 1999,
        "yearly_inr": 19999,
        "max_users": None,
        "max_invoices_per_month": None,
        "features": ["Unlimited users & invoices", "Bring Your Own Database (Neon / Supabase)", "MCP AI Assistant", "Priority Support & Remote View"],
    },
}


def _activate_subscription(db: Session, order: SubscriptionOrder, payment_id: str | None = None) -> None:
    if order.status == "paid":
        return
    company = db.query(CompanyProfile).filter(CompanyProfile.id == order.company_id).first()
    if company is None:
        return

    order.status = "paid"
    if payment_id:
        order.provider_payment_id = payment_id
    order.paid_at = datetime.now(timezone.utc)

    now = datetime.now(timezone.utc)
    current_exp = company.plan_expires_at
    if current_exp and current_exp.tzinfo is None:
        current_exp = current_exp.replace(tzinfo=timezone.utc)
    base = current_exp if (current_exp and current_exp > now) else now
    days = 365 if order.billing_cycle == "yearly" else 30

    company.plan_tier = order.plan_tier
    company.plan_expires_at = base + timedelta(days=days)
    plan_spec = PLAN_CATALOG.get(order.plan_tier, {})
    company.max_users = plan_spec.get("max_users")  # type: ignore[assignment]
    company.max_invoices_per_month = plan_spec.get("max_invoices_per_month")  # type: ignore[assignment]

    db.add(
        AuditLog(
            company_id=company.id,
            actor_user_id=None,
            action="update",
            entity_type="billing",
            entity_id=order.id,
            summary=f"Activated {order.plan_tier} ({order.billing_cycle}) via {order.provider}",
            changes={
                "plan_tier": company.plan_tier,
                "plan_expires_at": company.plan_expires_at.isoformat(),
                "amount_paise": order.amount_paise,
            },
        )
    )
    db.commit()


@router.get("/plans")
def get_billing_plans(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    users_used = (
        db.query(func.count(CompanyMembership.id))
        .filter(CompanyMembership.company_id == company.id, CompanyMembership.is_active.is_(True))
        .scalar()
        or 0
    )
    month_start = india_today().replace(day=1)
    invoices_this_month = (
        db.query(func.count(Invoice.id))
        .filter(Invoice.company_id == company.id, Invoice.invoice_date >= month_start)
        .scalar()
        or 0
    )
    from src.services.tenant_quotas import plan_expiry_state

    expiry_state, grace_days_left = plan_expiry_state(company)
    return {
        "plans": list(PLAN_CATALOG.values()),
        "current": {
            "plan_tier": company.plan_tier or "free",
            "plan_expires_at": company.plan_expires_at,
            "expiry_state": expiry_state,
            "grace_days_left": grace_days_left,
            "users_used": int(users_used),
            "max_users": company.max_users,
            "invoices_this_month": int(invoices_this_month),
            "max_invoices_per_month": company.max_invoices_per_month,
        },
        "gateways": {
            "razorpay_configured": bool(settings.RAZORPAY_KEY_ID and settings.RAZORPAY_KEY_SECRET),
            "razorpay_key_id": settings.RAZORPAY_KEY_ID,
            "stripe_configured": bool(settings.STRIPE_SECRET_KEY),
        },
    }


@router.get("/orders")
def list_company_orders(
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    company: CompanyProfile = Depends(get_active_company),
):
    orders = (
        db.query(SubscriptionOrder)
        .filter(SubscriptionOrder.company_id == company.id)
        .order_by(SubscriptionOrder.created_at.desc())
        .all()
    )
    return {
        "items": [
            {
                "id": o.id,
                "provider": o.provider,
                "provider_order_id": o.provider_order_id,
                "provider_payment_id": o.provider_payment_id,
                "plan_tier": o.plan_tier,
                "billing_cycle": o.billing_cycle,
                "amount_paise": o.amount_paise,
                "gst_amount_paise": o.gst_amount_paise,
                "currency": o.currency,
                "status": o.status,
                "paid_at": o.paid_at,
                "created_at": o.created_at,
            }
            for o in orders
        ]
    }


class CheckoutRequest(BaseModel):
    plan_tier: Literal["pro", "enterprise"]
    billing_cycle: Literal["monthly", "yearly"] = "monthly"
    provider: Literal["razorpay", "stripe"] = "razorpay"


@router.post("/checkout")
def create_checkout(
    payload: CheckoutRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    company: CompanyProfile = Depends(get_active_company),
):
    spec = PLAN_CATALOG[payload.plan_tier]
    base_inr = int(spec["yearly_inr"] if payload.billing_cycle == "yearly" else spec["monthly_inr"])  # type: ignore[arg-type]
    gst_inr = round(base_inr * 0.18)
    total_paise = (base_inr + gst_inr) * 100
    gst_paise = gst_inr * 100

    order = SubscriptionOrder(
        company_id=company.id,
        provider=payload.provider,
        plan_tier=payload.plan_tier,
        billing_cycle=payload.billing_cycle,
        amount_paise=total_paise,
        gst_amount_paise=gst_paise,
        currency="INR",
        status="created",
    )
    db.add(order)
    db.flush()

    checkout_url = None
    if payload.provider == "razorpay":
        if not (settings.RAZORPAY_KEY_ID and settings.RAZORPAY_KEY_SECRET):
            db.rollback()
            raise HTTPException(
                status_code=400,
                detail="Razorpay is not configured on this server. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
            )
        resp = httpx.post(
            "https://api.razorpay.com/v1/orders",
            auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET),
            json={
                "amount": total_paise,
                "currency": "INR",
                "receipt": f"sub_{order.id}_{company.id}",
                "notes": {"company_id": str(company.id), "order_id": str(order.id), "plan_tier": payload.plan_tier},
            },
            timeout=10.0,
        )
        if resp.status_code >= 400:
            db.rollback()
            raise HTTPException(status_code=502, detail=f"Razorpay order creation failed: {resp.text}")
        order.provider_order_id = resp.json().get("id")
    else:
        if not settings.STRIPE_SECRET_KEY:
            db.rollback()
            raise HTTPException(
                status_code=400,
                detail="Stripe is not configured on this server. Set STRIPE_SECRET_KEY.",
            )
        resp = httpx.post(
            "https://api.stripe.com/v1/checkout/sessions",
            headers={"Authorization": f"Bearer {settings.STRIPE_SECRET_KEY}"},
            data={
                "mode": "payment",
                "success_url": f"{settings.PUBLIC_APP_BASE_URL}/settings/billing?status=success&order_id={order.id}",
                "cancel_url": f"{settings.PUBLIC_APP_BASE_URL}/settings/billing?status=cancelled",
                "line_items[0][price_data][currency]": "inr",
                "line_items[0][price_data][unit_amount]": str(total_paise),
                "line_items[0][price_data][product_data][name]": f"GlyteTech-ERP {spec['name']} ({payload.billing_cycle})",
                "line_items[0][quantity]": "1",
                "metadata[order_id]": str(order.id),
                "metadata[company_id]": str(company.id),
            },
            timeout=10.0,
        )
        if resp.status_code >= 400:
            db.rollback()
            raise HTTPException(status_code=502, detail=f"Stripe session creation failed: {resp.text}")
        data = resp.json()
        order.provider_order_id = data.get("id")
        checkout_url = data.get("url")

    db.commit()
    db.refresh(order)
    return {
        "order_id": order.id,
        "provider": order.provider,
        "provider_order_id": order.provider_order_id,
        "amount_paise": order.amount_paise,
        "currency": order.currency,
        "razorpay_key_id": settings.RAZORPAY_KEY_ID if payload.provider == "razorpay" else None,
        "checkout_url": checkout_url,
    }


class RazorpayVerifyRequest(BaseModel):
    order_id: int
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


@router.post("/verify")
def verify_razorpay_payment(
    payload: RazorpayVerifyRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    company: CompanyProfile = Depends(get_active_company),
):
    if not settings.RAZORPAY_KEY_SECRET:
        raise HTTPException(status_code=400, detail="Razorpay secret is not configured")

    order = (
        db.query(SubscriptionOrder)
        .filter(SubscriptionOrder.id == payload.order_id, SubscriptionOrder.company_id == company.id)
        .first()
    )
    if order is None:
        raise HTTPException(status_code=404, detail="Subscription order not found")

    expected = hmac.new(
        settings.RAZORPAY_KEY_SECRET.encode("utf-8"),
        f"{payload.razorpay_order_id}|{payload.razorpay_payment_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, payload.razorpay_signature):
        raise HTTPException(status_code=400, detail="Invalid Razorpay payment signature")

    order.provider_order_id = payload.razorpay_order_id
    _activate_subscription(db, order, payment_id=payload.razorpay_payment_id)
    return {"ok": True, "plan_tier": company.plan_tier, "plan_expires_at": company.plan_expires_at}


@router.post("/webhooks/razorpay")
async def razorpay_webhook(
    request: Request,
    x_razorpay_signature: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    body = await request.body()
    secret = (settings.RAZORPAY_WEBHOOK_SECRET or settings.RAZORPAY_KEY_SECRET or "").strip()
    if not secret or not x_razorpay_signature:
        raise HTTPException(status_code=400, detail="Missing webhook signature or secret")

    expected = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, x_razorpay_signature):
        raise HTTPException(status_code=400, detail="Invalid Razorpay webhook signature")

    event = json.loads(body.decode("utf-8"))
    if event.get("event") in ("payment.captured", "order.paid"):
        pay_entity = event.get("payload", {}).get("payment", {}).get("entity", {})
        rzp_order_id = pay_entity.get("order_id")
        rzp_pay_id = pay_entity.get("id")
        if rzp_order_id:
            order = db.query(SubscriptionOrder).filter(SubscriptionOrder.provider_order_id == rzp_order_id).first()
            if order:
                _activate_subscription(db, order, payment_id=rzp_pay_id)
    return {"ok": True}


@router.post("/webhooks/stripe")
async def stripe_webhook(
    request: Request,
    stripe_signature: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    body = await request.body()
    secret = (settings.STRIPE_WEBHOOK_SECRET or "").strip()
    if not secret or not stripe_signature:
        raise HTTPException(status_code=400, detail="Missing Stripe signature or webhook secret")

    parts = dict(item.split("=", 1) for item in stripe_signature.split(",") if "=" in item)
    timestamp = parts.get("t", "")
    v1_sig = parts.get("v1", "")
    signed_payload = f"{timestamp}.{body.decode('utf-8')}".encode("utf-8")
    expected = hmac.new(secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
    if not v1_sig or not hmac.compare_digest(expected, v1_sig):
        raise HTTPException(status_code=400, detail="Invalid Stripe webhook signature")

    event = json.loads(body.decode("utf-8"))
    if event.get("type") == "checkout.session.completed":
        session_obj = event.get("data", {}).get("object", {})
        order_id_str = (session_obj.get("metadata") or {}).get("order_id")
        session_id = session_obj.get("id")
        payment_intent = session_obj.get("payment_intent")
        order = None
        if order_id_str and str(order_id_str).isdigit():
            order = db.query(SubscriptionOrder).filter(SubscriptionOrder.id == int(order_id_str)).first()
        elif session_id:
            order = db.query(SubscriptionOrder).filter(SubscriptionOrder.provider_order_id == session_id).first()
        if order:
            _activate_subscription(db, order, payment_id=payment_intent or session_id)
    return {"ok": True}
