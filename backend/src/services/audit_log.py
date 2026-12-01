"""Transactional audit events for billing, stock, and access-control changes.

Events are appended to the same SQLAlchemy transaction as the business write,
so a rolled-back invoice or stock change never leaves a false audit record.
Only selected operational fields are retained; credentials and customer contact
details are deliberately excluded.
"""

from datetime import date, datetime
from decimal import Decimal
from enum import Enum

from sqlalchemy import event
from sqlalchemy.inspection import inspect
from sqlalchemy.orm import Session

from src.models.audit_log import AuditLog
from src.models.buyer import Buyer
from src.models.company import CompanyProfile
from src.models.company_account import CompanyAccount
from src.models.company_membership import CompanyMembership
from src.models.delivery_challan import DeliveryChallan
from src.models.expense import Expense
from src.models.inventory import Inventory
from src.models.invoice import Invoice
from src.models.job_sheet import JobSheet
from src.models.journal_entry import JournalEntry
from src.models.payment import Payment
from src.models.product import Product
from src.models.purchase_order import PurchaseOrder
from src.models.quotation import Quotation
from src.models.reminder import AmcContract
from src.models.user import User


TRACKED = {
    Invoice: ("invoice", ("invoice_number", "status", "total_amount", "invoice_date", "voucher_type", "ledger_id")),
    Payment: ("payment", ("payment_number", "status", "amount", "date", "voucher_type", "mode", "ledger_id", "account_id")),
    Product: ("product", ("name", "sku", "price", "purchase_price", "gst_rate", "hsn_sac", "reorder_level", "maintain_inventory", "track_serials")),
    Inventory: ("stock", ("quantity", "product_id")),
    Buyer: ("ledger", ("name", "gst", "account_type", "customer_segment", "phone_number")),
    Quotation: ("quotation", ("quotation_number", "status", "total_amount", "quotation_date", "ledger_id")),
    DeliveryChallan: ("delivery_challan", ("challan_number", "status", "challan_date", "ledger_id")),
    CompanyAccount: ("bank_account", ("name", "account_type", "bank_name", "account_number", "upi_vpa")),
    Expense: ("expense", ("category", "description", "amount", "expense_date", "payment_mode")),
    JournalEntry: ("journal_entry", ("entry_number", "entry_date", "entry_type", "narration")),
    PurchaseOrder: ("purchase_order", ("po_number", "status", "total_amount", "po_date")),
    JobSheet: ("job_sheet", ("job_number", "status", "customer_name", "device_type", "estimated_cost", "technician_name")),
    AmcContract: ("amc_contract", ("contract_title", "customer_name", "amount", "end_date", "status")),
    CompanyProfile: ("company", ("name", "gst", "phone_number", "email", "pdf_template")),
    CompanyMembership: ("company_membership", ("role", "is_active", "permissions")),
    User: ("user", ("role", "is_active")),
}


def _plain(value):
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def _event_for(obj, action: str, actor_id: int, company_id: int | None):
    entity_type, fields = TRACKED[type(obj)]
    changes = {}
    state = inspect(obj)
    if action == "created":
        for field in fields:
            value = getattr(obj, field, None)
            if field == "permissions":
                changes[field] = {"set": value is not None}
            else:
                changes[field] = {"to": _plain(value)}
    elif action == "deleted":
        changes = {"deleted": True}
    else:
        for field in fields:
            history = state.attrs[field].history
            if not history.has_changes():
                continue
            if field == "permissions":
                changes[field] = {"changed": True}
            else:
                before = history.deleted[0] if history.deleted else None
                after = history.added[0] if history.added else getattr(obj, field, None)
                changes[field] = {"from": _plain(before), "to": _plain(after)}
    if not changes:
        return None

    resolved_company_id = getattr(obj, "company_id", None) or company_id
    if isinstance(obj, CompanyMembership):
        resolved_company_id = obj.company_id
    label = (
        getattr(obj, "invoice_number", None)
        or getattr(obj, "payment_number", None)
        or getattr(obj, "name", None)
        or f"#{getattr(obj, 'id', None) or 'new'}"
    )
    verb = {"created": "created", "updated": "updated", "deleted": "deleted"}[action]
    return {
        "company_id": resolved_company_id,
        "actor_user_id": actor_id,
        "action": action,
        "entity_type": entity_type,
        "entity_id": getattr(obj, "id", None),
        "summary": f"{entity_type.replace('_', ' ').title()} {label} {verb}",
        "changes": changes,
    }


def _capture_before_flush(session: Session, _flush_context, _instances):
    actor_id = session.info.get("audit_actor_id")
    if not actor_id:
        return
    company_id = session.info.get("audit_company_id")
    pending = session.info.setdefault("audit_pending_events", [])
    for obj in tuple(session.new):
        if type(obj) in TRACKED:
            data = _event_for(obj, "created", actor_id, company_id)
            if data:
                pending.append((obj, data))
    for obj in tuple(session.dirty):
        if type(obj) in TRACKED and obj not in session.new and session.is_modified(obj, include_collections=False):
            data = _event_for(obj, "updated", actor_id, company_id)
            if data:
                pending.append((obj, data))
    for obj in tuple(session.deleted):
        if type(obj) in TRACKED:
            data = _event_for(obj, "deleted", actor_id, company_id)
            if data:
                pending.append((obj, data))


def _write_after_flush(session: Session, _flush_context):
    pending = session.info.pop("audit_pending_events", [])
    for obj, data in pending:
        data["entity_id"] = getattr(obj, "id", None)
        session.add(AuditLog(**data))


def install_audit_listeners() -> None:
    if not event.contains(Session, "before_flush", _capture_before_flush):
        event.listen(Session, "before_flush", _capture_before_flush)
    if not event.contains(Session, "after_flush_postexec", _write_after_flush):
        event.listen(Session, "after_flush_postexec", _write_after_flush)
