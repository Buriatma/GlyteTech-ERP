"""Routes for automated WhatsApp & Email payment reminders and AMC renewals."""

from datetime import date, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from src.api.deps import get_tenant_db, get_active_company, get_current_user, require_company_role
from src.db.session import get_db
from src.models.buyer import Buyer
from src.models.company import CompanyProfile
from src.models.reminder import AmcContract, ReminderLog
from src.models.user import User, UserRole
from src.services.reminder_scheduler import (
    build_whatsapp_url,
    get_or_create_reminder_settings,
    list_expiring_amcs_for_company,
    list_overdue_invoices_for_company,
    list_upcoming_amc_visits_for_company,
    run_reminders_for_company,
    send_single_reminder,
)

router = APIRouter()


class ReminderSettingsUpdate(BaseModel):
    enabled: bool = True
    email_enabled: bool = True
    whatsapp_enabled: bool = True
    overdue_repeat_days: int = 3
    amc_days_before: int = 15
    daily_run_time: str = "09:00"
    whatsapp_webhook_url: str | None = None
    whatsapp_api_token: str | None = None


class AmcContractCreate(BaseModel):
    ledger_id: int | None = None
    customer_name: str
    customer_phone: str | None = None
    customer_email: str | None = None
    contract_title: str
    amount: float = 0
    billing_cycle: Literal["monthly", "quarterly", "half_yearly", "yearly"] = "yearly"
    start_date: date
    end_date: date
    auto_remind: bool = True
    notes: str | None = None
    next_visit_date: date | None = None
    next_visit_time: str | None = None
    visit_frequency: Literal["none", "one_time", "monthly", "quarterly", "half_yearly", "yearly"] = "none"
    visit_notes: str | None = None


class AmcContractUpdate(AmcContractCreate):
    status: Literal["active", "renewed", "expired", "cancelled"] = "active"


class SingleReminderRequest(BaseModel):
    reminder_type: Literal["overdue_invoice", "amc_renewal", "amc_visit"]
    channel: Literal["email", "whatsapp"]
    reference_id: int


def _normalize_visit_schedule(
    next_visit_date: date | None,
    next_visit_time: str | None,
    visit_frequency: str,
    visit_notes: str | None,
) -> tuple[date | None, str | None, str, str | None]:
    if not next_visit_date:
        return None, None, "none", (visit_notes or "").strip() or None
    cleaned_time = (next_visit_time or "").strip() or None
    freq = visit_frequency if visit_frequency != "none" else "one_time"
    return next_visit_date, cleaned_time, freq, (visit_notes or "").strip() or None


def _serialize_amc(row: AmcContract, company_name: str) -> dict:
    days_left = (row.end_date - date.today()).days
    msg = (
        f"Hello {row.customer_name}, your AMC '{row.contract_title}' with {company_name} "
        f"is due for renewal on {row.end_date.isoformat()} (₹{float(row.amount or 0):,.2f})."
    )
    visit_whatsapp_url = None
    if row.next_visit_date:
        time_part = f" at {row.next_visit_time}" if row.next_visit_time else ""
        visit_msg = (
            f"Hello {row.customer_name}, reminder from {company_name}: your AMC service visit "
            f"for '{row.contract_title}' is scheduled on {row.next_visit_date.isoformat()}{time_part}."
        )
        visit_whatsapp_url = build_whatsapp_url(row.customer_phone, visit_msg)
    return {
        "id": row.id,
        "ledger_id": row.ledger_id,
        "customer_name": row.customer_name,
        "customer_phone": row.customer_phone,
        "customer_email": row.customer_email,
        "contract_title": row.contract_title,
        "amount": float(row.amount or 0),
        "billing_cycle": row.billing_cycle,
        "start_date": row.start_date.isoformat(),
        "end_date": row.end_date.isoformat(),
        "days_left": days_left,
        "status": row.status,
        "auto_remind": bool(row.auto_remind),
        "notes": row.notes,
        "next_visit_date": row.next_visit_date.isoformat() if row.next_visit_date else None,
        "next_visit_time": row.next_visit_time,
        "visit_frequency": row.visit_frequency or "none",
        "visit_notes": row.visit_notes,
        "last_visit_at": row.last_visit_at.isoformat() if row.last_visit_at else None,
        "company_name": company_name,
        "last_reminded_at": row.last_reminded_at.isoformat() if row.last_reminded_at else None,
        "whatsapp_url": build_whatsapp_url(row.customer_phone, msg),
        "visit_whatsapp_url": visit_whatsapp_url,
    }


@router.get("/settings")
def get_settings(
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    cfg = get_or_create_reminder_settings(db, active_company.id)
    return {
        "enabled": bool(cfg.enabled),
        "email_enabled": bool(cfg.email_enabled),
        "whatsapp_enabled": bool(cfg.whatsapp_enabled),
        "overdue_repeat_days": cfg.overdue_repeat_days,
        "amc_days_before": cfg.amc_days_before,
        "daily_run_time": cfg.daily_run_time,
        "whatsapp_webhook_url": cfg.whatsapp_webhook_url or "",
        "whatsapp_api_token": cfg.whatsapp_api_token or "",
        "last_run_at": cfg.last_run_at.isoformat() if cfg.last_run_at else None,
    }


@router.put("/settings")
def update_settings(
    payload: ReminderSettingsUpdate,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    cfg = get_or_create_reminder_settings(db, active_company.id)
    cfg.enabled = payload.enabled
    cfg.email_enabled = payload.email_enabled
    cfg.whatsapp_enabled = payload.whatsapp_enabled
    cfg.overdue_repeat_days = max(1, payload.overdue_repeat_days)
    cfg.amc_days_before = max(1, payload.amc_days_before)
    cfg.daily_run_time = payload.daily_run_time.strip() or "09:00"
    cfg.whatsapp_webhook_url = (payload.whatsapp_webhook_url or "").strip() or None
    cfg.whatsapp_api_token = (payload.whatsapp_api_token or "").strip() or None
    db.commit()
    db.refresh(cfg)
    return {"message": "Reminder settings updated"}


@router.get("/overview")
def get_overview(
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    cfg = get_or_create_reminder_settings(db, active_company.id)
    overdue = list_overdue_invoices_for_company(db, active_company.id)
    for item in overdue:
        msg = (
            f"Hello {item['customer_name']}, payment reminder from {active_company.name}: "
            f"Invoice {item['invoice_number']} for ₹{item['remaining_amount']:,.2f} was due on {item['due_date']}."
        )
        item["whatsapp_url"] = build_whatsapp_url(item.get("customer_phone"), msg)

    expiring_amcs = [
        _serialize_amc(a, active_company.name)
        for a in list_expiring_amcs_for_company(db, active_company.id, cfg.amc_days_before)
    ]
    upcoming_visits = [
        _serialize_amc(a, active_company.name)
        for a in list_upcoming_amc_visits_for_company(db, active_company.id, cfg.amc_days_before)
    ]
    logs = (
        db.query(ReminderLog)
        .filter(ReminderLog.company_id == active_company.id)
        .order_by(ReminderLog.created_at.desc())
        .limit(50)
        .all()
    )
    return {
        "overdue_invoices": overdue,
        "expiring_amcs": expiring_amcs,
        "upcoming_visits": upcoming_visits,
        "logs": [
            {
                "id": l.id,
                "reminder_type": l.reminder_type,
                "channel": l.channel,
                "reference_id": l.reference_id,
                "reference_label": l.reference_label,
                "recipient_name": l.recipient_name,
                "recipient_contact": l.recipient_contact,
                "amount": float(l.amount or 0),
                "due_date": l.due_date.isoformat() if l.due_date else None,
                "status": l.status,
                "detail": l.detail,
                "whatsapp_url": l.whatsapp_url,
                "created_at": l.created_at.isoformat(),
            }
            for l in logs
        ],
    }


@router.post("/run-now")
async def run_now(
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    return await run_reminders_for_company(
        db, active_company.id, user_id=current_user.id, force=True
    )


@router.post("/send-single")
async def send_single(
    payload: SingleReminderRequest,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    try:
        log = await send_single_reminder(
            db,
            company_id=active_company.id,
            reminder_type=payload.reminder_type,
            channel=payload.channel,
            reference_id=payload.reference_id,
            user_id=current_user.id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {
        "status": log.status,
        "detail": log.detail,
        "whatsapp_url": log.whatsapp_url,
    }


@router.get("/amc")
def list_amc_contracts(
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    rows = (
        db.query(AmcContract)
        .filter(AmcContract.company_id == active_company.id)
        .order_by(AmcContract.end_date.asc())
        .all()
    )
    return [_serialize_amc(r, active_company.name) for r in rows]


@router.post("/amc", status_code=201)
def create_amc_contract(
    payload: AmcContractCreate,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    customer_name = payload.customer_name.strip()
    customer_phone = (payload.customer_phone or "").strip() or None
    customer_email = (payload.customer_email or "").strip() or None
    if payload.ledger_id:
        ledger = db.query(Buyer).filter(Buyer.id == payload.ledger_id, Buyer.company_id == active_company.id).first()
        if ledger:
            customer_name = customer_name or ledger.name
            customer_phone = customer_phone or ledger.phone_number
            customer_email = customer_email or ledger.email

    v_date, v_time, v_freq, v_notes = _normalize_visit_schedule(
        payload.next_visit_date,
        payload.next_visit_time,
        payload.visit_frequency,
        payload.visit_notes,
    )
    row = AmcContract(
        company_id=active_company.id,
        ledger_id=payload.ledger_id,
        customer_name=customer_name,
        customer_phone=customer_phone,
        customer_email=customer_email,
        contract_title=payload.contract_title.strip(),
        amount=payload.amount,
        billing_cycle=payload.billing_cycle,
        start_date=payload.start_date,
        end_date=payload.end_date,
        auto_remind=payload.auto_remind,
        notes=(payload.notes or "").strip() or None,
        next_visit_date=v_date,
        next_visit_time=v_time,
        visit_frequency=v_freq,
        visit_notes=v_notes,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_amc(row, active_company.name)


@router.put("/amc/{amc_id}")
def update_amc_contract(
    amc_id: int,
    payload: AmcContractUpdate,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    row = db.query(AmcContract).filter(AmcContract.id == amc_id, AmcContract.company_id == active_company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="AMC contract not found")
    row.ledger_id = payload.ledger_id
    row.customer_name = payload.customer_name.strip()
    row.customer_phone = (payload.customer_phone or "").strip() or None
    row.customer_email = (payload.customer_email or "").strip() or None
    row.contract_title = payload.contract_title.strip()
    row.amount = payload.amount
    row.billing_cycle = payload.billing_cycle
    row.start_date = payload.start_date
    row.end_date = payload.end_date
    v_date, v_time, v_freq, v_notes = _normalize_visit_schedule(
        payload.next_visit_date,
        payload.next_visit_time,
        payload.visit_frequency,
        payload.visit_notes,
    )
    row.status = payload.status
    row.auto_remind = payload.auto_remind
    row.notes = (payload.notes or "").strip() or None
    row.next_visit_date = v_date
    row.next_visit_time = v_time
    row.visit_frequency = v_freq
    row.visit_notes = v_notes
    db.commit()
    db.refresh(row)
    return _serialize_amc(row, active_company.name)


@router.post("/amc/{amc_id}/complete-visit")
def complete_amc_visit(
    amc_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    row = db.query(AmcContract).filter(AmcContract.id == amc_id, AmcContract.company_id == active_company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="AMC contract not found")
    row.last_visit_at = date.today()
    cycle_days = {"monthly": 30, "quarterly": 90, "half_yearly": 182, "yearly": 365}.get(row.visit_frequency or "")
    if cycle_days:
        base_date = max(row.next_visit_date or date.today(), date.today())
        row.next_visit_date = base_date + timedelta(days=cycle_days)
    else:
        row.next_visit_date = None
        row.next_visit_time = None
        row.visit_frequency = "none"
    db.commit()
    db.refresh(row)
    return _serialize_amc(row, active_company.name)


@router.post("/amc/{amc_id}/renew")
def renew_amc_contract(
    amc_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    row = db.query(AmcContract).filter(AmcContract.id == amc_id, AmcContract.company_id == active_company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="AMC contract not found")
    cycle_days = {"monthly": 30, "quarterly": 90, "half_yearly": 182, "yearly": 365}.get(row.billing_cycle, 365)
    base_date = max(row.end_date, date.today())
    row.start_date = base_date
    row.end_date = base_date + timedelta(days=cycle_days)
    row.status = "active"
    db.commit()
    db.refresh(row)
    return _serialize_amc(row, active_company.name)


@router.delete("/amc/{amc_id}", status_code=204)
def delete_amc_contract(
    amc_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    row = db.query(AmcContract).filter(AmcContract.id == amc_id, AmcContract.company_id == active_company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="AMC contract not found")
    db.delete(row)
    db.commit()
