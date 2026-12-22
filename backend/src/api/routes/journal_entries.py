from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from src.api.deps import get_tenant_db, get_active_company, get_current_user, get_db
from src.models.company import CompanyProfile
from src.models.journal_entry import JournalEntry
from src.models.user import User

router = APIRouter()


class JournalEntryIn(BaseModel):
    entry_type: Literal["journal", "contra"] = "journal"
    entry_date: str = Field(..., min_length=8, max_length=32)
    debit_account: str = Field(..., min_length=1, max_length=120)
    credit_account: str = Field(..., min_length=1, max_length=120)
    amount: float = Field(..., gt=0)
    narration: str | None = None


class JournalEntryOut(BaseModel):
    id: int
    company_id: int
    voucher_number: str
    entry_type: str
    entry_date: str
    debit_account: str
    credit_account: str
    amount: float
    narration: str | None = None

    class Config:
        from_attributes = True


@router.get("/", response_model=list[JournalEntryOut])
def list_journal_entries(
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    return (
        db.query(JournalEntry)
        .filter(JournalEntry.company_id == company.id)
        .order_by(JournalEntry.entry_date.desc(), JournalEntry.id.desc())
        .all()
    )


@router.post("/", response_model=JournalEntryOut, status_code=201)
def create_journal_entry(
    payload: JournalEntryIn,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    count = db.query(JournalEntry).filter(JournalEntry.company_id == company.id).count()
    prefix = "CNT" if payload.entry_type == "contra" else "JRN"
    row = JournalEntry(
        company_id=company.id,
        voucher_number=f"{prefix}-{count + 1:04d}",
        entry_type=payload.entry_type,
        entry_date=payload.entry_date.strip(),
        debit_account=payload.debit_account.strip(),
        credit_account=payload.credit_account.strip(),
        amount=payload.amount,
        narration=payload.narration.strip() if payload.narration else None,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.delete("/{entry_id}", status_code=204)
def delete_journal_entry(
    entry_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    row = db.query(JournalEntry).filter(JournalEntry.id == entry_id, JournalEntry.company_id == company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Journal entry not found")
    db.delete(row)
    db.commit()
