"""Automated WhatsApp & Email payment reminders and AMC renewal scheduler."""

from __future__ import annotations

import asyncio
import logging
from datetime import date, datetime, timedelta
from urllib.parse import quote

import httpx
from sqlalchemy.orm import Session

from src.db.session import SessionLocal
from src.models.buyer import Buyer
from src.models.company import CompanyProfile
from src.models.invoice import Invoice
from src.models.reminder import AmcContract, ReminderLog, ReminderSettings
from src.services.invoice_payments import build_invoice_payment_summaries
from src.services.mail import send_email

logger = logging.getLogger(__name__)

_scheduler_task: asyncio.Task | None = None


def _digits_only(phone: str | None) -> str:
    if not phone:
        return ""
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) == 10:
        return f"91{digits}"
    return digits


def build_whatsapp_url(phone: str | None, message: str) -> str | None:
    digits = _digits_only(phone)
    if not digits:
        return None
    return f"https://wa.me/{digits}?text={quote(message)}"


def get_or_create_reminder_settings(db: Session, company_id: int) -> ReminderSettings:
    row = db.query(ReminderSettings).filter(ReminderSettings.company_id == company_id).first()
    if row is None:
        row = ReminderSettings(company_id=company_id)
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def list_overdue_invoices_for_company(db: Session, company_id: int) -> list[dict]:
    today = date.today()
    invoices = (
        db.query(Invoice)
        .filter(
            Invoice.company_id == company_id,
            Invoice.status == "active",
            Invoice.voucher_type == "sales",
            Invoice.due_date.isnot(None),
            Invoice.due_date < today,
        )
        .order_by(Invoice.due_date.asc())
        .all()
    )
    if not invoices:
        return []

    summaries = build_invoice_payment_summaries(db, invoices)
    ledger_ids = {inv.ledger_id for inv in invoices if inv.ledger_id}
    ledgers = (
        {l.id: l for l in db.query(Buyer).filter(Buyer.id.in_(ledger_ids)).all()}
        if ledger_ids
        else {}
    )

    overdue: list[dict] = []
    for inv in invoices:
        summary = summaries.get(inv.id)
        remaining = float(summary.remaining_amount if summary else inv.total_amount or 0)
        if remaining <= 0.01:
            continue
        ledger = ledgers.get(inv.ledger_id) if inv.ledger_id else None
        due_d = inv.due_date.date() if isinstance(inv.due_date, datetime) else inv.due_date
        overdue.append({
            "invoice_id": inv.id,
            "invoice_number": inv.invoice_number or f"INV-{inv.id}",
            "customer_name": inv.ledger_name or (ledger.name if ledger else "Customer"),
            "customer_phone": ledger.phone_number if ledger else None,
            "customer_email": ledger.email if ledger else None,
            "due_date": due_d.isoformat() if due_d else None,
            "days_overdue": (today - due_d).days if due_d else 0,
            "total_amount": float(inv.total_amount or 0),
            "remaining_amount": round(remaining, 2),
        })
    return overdue


def list_expiring_amcs_for_company(db: Session, company_id: int, days_before: int = 15) -> list[AmcContract]:
    cutoff = date.today() + timedelta(days=max(days_before, 0))
    return (
        db.query(AmcContract)
        .filter(
            AmcContract.company_id == company_id,
            AmcContract.status == "active",
            AmcContract.end_date <= cutoff,
        )
        .order_by(AmcContract.end_date.asc())
        .all()
    )


def list_upcoming_amc_visits_for_company(db: Session, company_id: int, days_ahead: int = 15) -> list[AmcContract]:
    cutoff = date.today() + timedelta(days=max(days_ahead, 0))
    return (
        db.query(AmcContract)
        .filter(
            AmcContract.company_id == company_id,
            AmcContract.status == "active",
            AmcContract.next_visit_date.isnot(None),
            AmcContract.next_visit_date <= cutoff,
        )
        .order_by(AmcContract.next_visit_date.asc())
        .all()
    )


def _recently_reminded(
    db: Session,
    company_id: int,
    reminder_type: str,
    reference_id: int,
    repeat_days: int,
) -> bool:
    since = datetime.utcnow() - timedelta(days=max(repeat_days, 1))
    existing = (
        db.query(ReminderLog)
        .filter(
            ReminderLog.company_id == company_id,
            ReminderLog.reminder_type == reminder_type,
            ReminderLog.reference_id == reference_id,
            ReminderLog.created_at >= since,
            ReminderLog.status.in_(("sent", "whatsapp_ready")),
        )
        .first()
    )
    return existing is not None


def _send_whatsapp_via_webhook(
    settings_obj: ReminderSettings,
    phone: str | None,
    message: str,
) -> tuple[str, str, str | None]:
    wa_url = build_whatsapp_url(phone, message)
    digits = _digits_only(phone)
    if not digits:
        return "failed", "No customer phone number available", None

    webhook = (settings_obj.whatsapp_webhook_url or "").strip()
    if not webhook:
        from src.services.whatsapp_sender import send_company_whatsapp

        ok, detail = send_company_whatsapp(settings_obj.company_id, phone, message)
        if ok:
            return "sent", detail, wa_url
        return "whatsapp_ready", "WhatsApp message link generated (connect Baileys QR or webhook for auto-push)", wa_url

    headers = {"Content-Type": "application/json"}
    token = (settings_obj.whatsapp_api_token or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"

    try:
        resp = httpx.post(
            webhook,
            json={"phone": digits, "message": message},
            headers=headers,
            timeout=10.0,
        )
        if 200 <= resp.status_code < 300:
            return "sent", f"Delivered via WhatsApp webhook (HTTP {resp.status_code})", wa_url
        return "failed", f"Webhook returned HTTP {resp.status_code}", wa_url
    except Exception as exc:
        return "failed", f"Webhook error: {exc}", wa_url


def _reminder_email_html(
    *,
    company_name: str,
    company_email: str | None,
    company_phone: str | None,
    recipient_name: str,
    headline: str,
    summary_label: str,
    amount_str: str,
    due_str: str,
    body_text: str,
) -> str:
    return f"""<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;background:#0f172a;border-radius:20px;border:1px solid #1e293b;color:#f8fafc;">
  <tr><td style="padding:28px 26px;">
    <p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:#10b981;">{company_name}</p>
    <h2 style="margin:0 0 14px;font-size:22px;color:#f8fafc;">{headline}</h2>
    <p style="margin:0 0 16px;font-size:15px;color:#cbd5e1;line-height:1.6;">Dear <strong>{recipient_name}</strong>,<br><br>{body_text}</p>
    <div style="background:#090d16;border:1px solid #1e293b;border-radius:14px;padding:16px 18px;margin-bottom:16px;">
      <p style="margin:0 0 4px;font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:#94a3b8;">{summary_label}</p>
      <p style="margin:0 0 8px;font-size:28px;font-weight:800;color:#34d399;">{amount_str}</p>
      <p style="margin:0;font-size:13px;color:#94a3b8;">Due Date: <strong style="color:#f8fafc;">{due_str}</strong></p>
    </div>
    <p style="margin:0;font-size:13px;color:#94a3b8;">For any queries, reply to {company_email or company_name} or call {company_phone or ''}.</p>
  </td></tr>
</table>
</body></html>"""


async def send_single_reminder(
    db: Session,
    *,
    company_id: int,
    reminder_type: str,
    channel: str,
    reference_id: int,
    user_id: int | None = None,
) -> ReminderLog:
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    company_name = company.name if company else "GlyteTech-ERP"
    company_email = getattr(company, "email", None)
    company_phone = getattr(company, "phone_number", None)
    settings_obj = get_or_create_reminder_settings(db, company_id)

    if reminder_type == "overdue_invoice":
        overdue_items = list_overdue_invoices_for_company(db, company_id)
        item = next((i for i in overdue_items if i["invoice_id"] == reference_id), None)
        if item is None:
            raise ValueError("Overdue invoice not found or already paid")
        ref_label = item["invoice_number"]
        recipient_name = item["customer_name"]
        phone = item["customer_phone"]
        email = item["customer_email"]
        amount = item["remaining_amount"]
        due_date = date.fromisoformat(item["due_date"]) if item["due_date"] else None
        subject = f"Payment Reminder: Invoice {ref_label} (₹{amount:,.2f} overdue)"
        msg = (
            f"Hello {recipient_name}, gentle reminder from {company_name}: "
            f"Invoice {ref_label} for ₹{amount:,.2f} was due on {item['due_date']} "
            f"({item['days_overdue']} days overdue). Kindly arrange payment at your earliest convenience."
        )
        headline = f"Payment Reminder — {ref_label}"
        summary_label = "Overdue Balance"
    elif reminder_type == "amc_renewal":
        amc = db.query(AmcContract).filter(AmcContract.id == reference_id, AmcContract.company_id == company_id).first()
        if amc is None:
            raise ValueError("AMC contract not found")
        ref_label = amc.contract_title
        recipient_name = amc.customer_name
        phone = amc.customer_phone
        email = amc.customer_email
        amount = float(amc.amount or 0)
        due_date = amc.end_date
        subject = f"AMC Renewal Reminder: {ref_label} (Due {amc.end_date.isoformat()})"
        msg = (
            f"Hello {recipient_name}, your Annual Maintenance Contract '{ref_label}' with {company_name} "
            f"is due for renewal on {amc.end_date.isoformat()} (Amount: ₹{amount:,.2f}). "
            f"Reply or call {company_phone or ''} to renew without service interruption."
        )
        headline = f"AMC Renewal — {ref_label}"
        summary_label = "Renewal Amount"
    elif reminder_type == "amc_visit":
        amc = db.query(AmcContract).filter(AmcContract.id == reference_id, AmcContract.company_id == company_id).first()
        if amc is None or not amc.next_visit_date:
            raise ValueError("AMC visit schedule not found")
        ref_label = amc.contract_title
        recipient_name = amc.customer_name
        phone = amc.customer_phone
        email = amc.customer_email
        amount = float(amc.amount or 0)
        due_date = amc.next_visit_date
        time_part = f" at {amc.next_visit_time}" if amc.next_visit_time else ""
        notes_part = f" Notes: {amc.visit_notes}" if amc.visit_notes else ""
        subject = f"AMC Service Visit Reminder: {ref_label} ({amc.next_visit_date.isoformat()}{time_part})"
        msg = (
            f"Hello {recipient_name}, service visit reminder from {company_name}: "
            f"your AMC visit for '{ref_label}' is scheduled on {amc.next_visit_date.isoformat()}{time_part}.{notes_part} "
            f"Call {company_phone or ''} if you need to reschedule."
        )
        headline = f"AMC Service Visit — {ref_label}"
        summary_label = "AMC Contract Value"
    else:
        raise ValueError("Invalid reminder_type")

    status = "failed"
    detail = ""
    wa_url: str | None = None
    contact = email if channel == "email" else phone

    if channel == "email":
        if not email:
            detail = "No customer email address on record"
        else:
            html_body = _reminder_email_html(
                company_name=company_name,
                company_email=company_email,
                company_phone=company_phone,
                recipient_name=recipient_name,
                headline=headline,
                summary_label=summary_label,
                amount_str=f"₹{amount:,.2f}",
                due_str=due_date.isoformat() if due_date else "—",
                body_text=msg,
            )
            try:
                await send_email(
                    db=db,
                    to=email,
                    subject=subject,
                    html_body=html_body,
                    company_id=company_id,
                    email_type=reminder_type,
                    reference_id=reference_id,
                    sent_by_user_id=user_id,
                )
                status = "sent"
                detail = f"Email sent to {email}"
            except Exception as exc:
                status = "failed"
                detail = str(exc)
    elif channel == "whatsapp":
        status, detail, wa_url = _send_whatsapp_via_webhook(settings_obj, phone, msg)
    else:
        raise ValueError("Invalid channel")

    log = ReminderLog(
        company_id=company_id,
        reminder_type=reminder_type,
        channel=channel,
        reference_id=reference_id,
        reference_label=ref_label,
        recipient_name=recipient_name,
        recipient_contact=contact,
        amount=amount,
        due_date=due_date,
        status=status,
        detail=detail,
        whatsapp_url=wa_url,
    )
    db.add(log)
    if reminder_type == "amc_renewal" and status in ("sent", "whatsapp_ready"):
        amc_row = db.query(AmcContract).filter(AmcContract.id == reference_id).first()
        if amc_row:
            amc_row.last_reminded_at = datetime.utcnow()
    db.commit()
    db.refresh(log)
    return log


async def run_reminders_for_company(
    db: Session,
    company_id: int,
    *,
    user_id: int | None = None,
    force: bool = False,
) -> dict:
    settings_obj = get_or_create_reminder_settings(db, company_id)
    if not force and not settings_obj.enabled:
        return {"skipped": True, "reason": "Reminders disabled", "emails_sent": 0, "whatsapp_processed": 0, "errors": 0}

    emails_sent = 0
    whatsapp_processed = 0
    errors = 0

    overdue = list_overdue_invoices_for_company(db, company_id)
    for inv in overdue:
        ref_id = inv["invoice_id"]
        if not force and _recently_reminded(db, company_id, "overdue_invoice", ref_id, settings_obj.overdue_repeat_days):
            continue
        if settings_obj.email_enabled and inv.get("customer_email"):
            log = await send_single_reminder(
                db, company_id=company_id, reminder_type="overdue_invoice", channel="email", reference_id=ref_id, user_id=user_id
            )
            if log.status == "sent":
                emails_sent += 1
            else:
                errors += 1
        if settings_obj.whatsapp_enabled and inv.get("customer_phone"):
            log = await send_single_reminder(
                db, company_id=company_id, reminder_type="overdue_invoice", channel="whatsapp", reference_id=ref_id, user_id=user_id
            )
            if log.status in ("sent", "whatsapp_ready"):
                whatsapp_processed += 1
            else:
                errors += 1

    amcs = list_expiring_amcs_for_company(db, company_id, settings_obj.amc_days_before)
    for amc in amcs:
        if not amc.auto_remind:
            continue
        if not force and _recently_reminded(db, company_id, "amc_renewal", amc.id, settings_obj.overdue_repeat_days):
            continue
        if settings_obj.email_enabled and amc.customer_email:
            log = await send_single_reminder(
                db, company_id=company_id, reminder_type="amc_renewal", channel="email", reference_id=amc.id, user_id=user_id
            )
            if log.status == "sent":
                emails_sent += 1
            else:
                errors += 1
        if settings_obj.whatsapp_enabled and amc.customer_phone:
            log = await send_single_reminder(
                db, company_id=company_id, reminder_type="amc_renewal", channel="whatsapp", reference_id=amc.id, user_id=user_id
            )
            if log.status in ("sent", "whatsapp_ready"):
                whatsapp_processed += 1
            else:
                errors += 1

    upcoming_visits = list_upcoming_amc_visits_for_company(db, company_id, settings_obj.amc_days_before)
    for amc in upcoming_visits:
        if not amc.auto_remind:
            continue
        if not force and _recently_reminded(db, company_id, "amc_visit", amc.id, settings_obj.overdue_repeat_days):
            continue
        if settings_obj.email_enabled and amc.customer_email:
            log = await send_single_reminder(
                db, company_id=company_id, reminder_type="amc_visit", channel="email", reference_id=amc.id, user_id=user_id
            )
            if log.status == "sent":
                emails_sent += 1
            else:
                errors += 1
        if settings_obj.whatsapp_enabled and amc.customer_phone:
            log = await send_single_reminder(
                db, company_id=company_id, reminder_type="amc_visit", channel="whatsapp", reference_id=amc.id, user_id=user_id
            )
            if log.status in ("sent", "whatsapp_ready"):
                whatsapp_processed += 1
            else:
                errors += 1

    settings_obj.last_run_at = datetime.utcnow()
    db.commit()
    return {
        "skipped": False,
        "emails_sent": emails_sent,
        "whatsapp_processed": whatsapp_processed,
        "errors": errors,
    }


async def _scheduler_loop() -> None:
    while True:
        try:
            await asyncio.sleep(3600)
            db = SessionLocal()
            try:
                configs = db.query(ReminderSettings).filter(ReminderSettings.enabled.is_(True)).all()
                for cfg in configs:
                    await run_reminders_for_company(db, cfg.company_id, force=False)
            finally:
                db.close()
        except asyncio.CancelledError:
            break
        except Exception:
            logger.exception("Reminder scheduler tick failed")


def start_reminder_scheduler() -> None:
    global _scheduler_task
    if _scheduler_task is None or _scheduler_task.done():
        _scheduler_task = asyncio.create_task(_scheduler_loop())
        logger.info("Payment & AMC reminder scheduler started.")


async def stop_reminder_scheduler() -> None:
    global _scheduler_task
    if _scheduler_task is not None:
        _scheduler_task.cancel()
        try:
            await _scheduler_task
        except asyncio.CancelledError:
            pass
        _scheduler_task = None
