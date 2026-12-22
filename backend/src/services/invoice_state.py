"""Formal invoice lifecycle state machine and immutable audit trail."""

from __future__ import annotations

from fastapi import HTTPException, Request
from sqlalchemy.orm import Session

from src.models.enterprise import InvoiceAuditLog

ALLOWED_INVOICE_TRANSITIONS: dict[str | None, set[str]] = {
    None: {"draft", "active"},
    "draft": {"draft", "active", "cancelled"},
    "active": {"active", "cancelled"},
    "cancelled": set(),
}


def validate_invoice_transition(current_status: str | None, target_status: str) -> None:
    allowed = ALLOWED_INVOICE_TRANSITIONS.get(current_status, set())
    if target_status not in allowed:
        raise HTTPException(
            status_code=409,
            detail=f"Invalid invoice state transition: {current_status or 'new'} -> {target_status}",
        )


def record_invoice_audit(
    db: Session,
    *,
    company_id: int,
    invoice_id: int,
    user_id: int | None,
    previous_status: str | None,
    new_status: str,
    request: Request | None = None,
    notes: str | None = None,
) -> InvoiceAuditLog:
    ip = None
    if request is not None:
        xff = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
        ip = xff or (request.client.host if request.client else None)
    entry = InvoiceAuditLog(
        company_id=company_id,
        invoice_id=invoice_id,
        user_id=user_id,
        previous_status=previous_status,
        new_status=new_status,
        ip_address=ip[:64] if ip else None,
        notes=notes,
    )
    db.add(entry)
    return entry
