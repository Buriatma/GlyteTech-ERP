"""Tenant-facing Help & Support ticket routes."""

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, get_current_user, get_db
from src.models.company import CompanyProfile
from src.models.support_ticket import SupportTicket, SupportTicketMessage
from src.models.user import User

router = APIRouter()


class TicketCreateRequest(BaseModel):
    subject: str = Field(min_length=3, max_length=200)
    category: Literal["billing", "technical", "feature", "byo_db", "other"] = "technical"
    priority: Literal["low", "normal", "high", "urgent"] = "normal"
    message: str = Field(min_length=3, max_length=4000)


class TicketReplyRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)


def _serialize_ticket(db: Session, t: SupportTicket, include_messages: bool = False) -> dict[str, object]:
    sender_ids = {m.sender_user_id for m in t.messages if m.sender_user_id} | {t.user_id}
    users_by_id = {
        u.id: u
        for u in db.query(User).filter(User.id.in_(sender_ids)).all()
    } if sender_ids else {}
    company = db.query(CompanyProfile).filter(CompanyProfile.id == t.company_id).first() if t.company_id else None
    creator = users_by_id.get(t.user_id)
    out: dict[str, object] = {
        "id": t.id,
        "company_id": t.company_id,
        "company_name": company.name if company else None,
        "user_id": t.user_id,
        "user_email": creator.email if creator else None,
        "user_name": creator.full_name if creator else None,
        "assigned_to_user_id": t.assigned_to_user_id,
        "subject": t.subject,
        "category": t.category,
        "priority": t.priority,
        "status": t.status,
        "message_count": len(t.messages),
        "created_at": t.created_at,
        "updated_at": t.updated_at,
        "resolved_at": t.resolved_at,
    }
    if include_messages:
        out["messages"] = [
            {
                "id": m.id,
                "sender_user_id": m.sender_user_id,
                "sender_name": (
                    users_by_id[m.sender_user_id].full_name
                    if m.sender_user_id and m.sender_user_id in users_by_id
                    else ("Support Team" if m.sender_type == "platform" else "User")
                ),
                "sender_type": m.sender_type,
                "message": m.message,
                "created_at": m.created_at,
            }
            for m in t.messages
        ]
    return out


@router.get("")
def list_my_tickets(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    tickets = (
        db.query(SupportTicket)
        .filter(SupportTicket.company_id == company.id)
        .order_by(SupportTicket.updated_at.desc())
        .all()
    )
    return {"items": [_serialize_ticket(db, t) for t in tickets]}


@router.post("")
def create_ticket(
    payload: TicketCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    ticket = SupportTicket(
        company_id=company.id,
        user_id=current_user.id,
        subject=payload.subject.strip(),
        category=payload.category,
        priority=payload.priority,
        status="open",
    )
    db.add(ticket)
    db.flush()
    db.add(
        SupportTicketMessage(
            ticket_id=ticket.id,
            sender_user_id=current_user.id,
            sender_type="tenant",
            message=payload.message.strip(),
        )
    )
    db.commit()
    db.refresh(ticket)
    return _serialize_ticket(db, ticket, include_messages=True)


@router.get("/{ticket_id}")
def get_my_ticket(
    ticket_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    ticket = (
        db.query(SupportTicket)
        .filter(SupportTicket.id == ticket_id, SupportTicket.company_id == company.id)
        .first()
    )
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found")
    return _serialize_ticket(db, ticket, include_messages=True)


@router.post("/{ticket_id}/reply")
def reply_to_my_ticket(
    ticket_id: int,
    payload: TicketReplyRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    ticket = (
        db.query(SupportTicket)
        .filter(SupportTicket.id == ticket_id, SupportTicket.company_id == company.id)
        .first()
    )
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found")

    db.add(
        SupportTicketMessage(
            ticket_id=ticket.id,
            sender_user_id=current_user.id,
            sender_type="tenant",
            message=payload.message.strip(),
        )
    )
    if ticket.status in ("waiting_user", "resolved", "closed"):
        ticket.status = "open"
    ticket.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(ticket)
    return _serialize_ticket(db, ticket, include_messages=True)
