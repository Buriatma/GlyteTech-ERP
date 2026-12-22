from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from src.api.deps import get_tenant_db, get_active_company, get_current_user, get_db
from src.models.company import CompanyProfile
from src.models.expense import Expense
from src.models.user import User

router = APIRouter()


class ExpenseIn(BaseModel):
    category: str = Field(default="Other", max_length=64)
    description: str = Field(..., min_length=1)
    amount: float = Field(..., gt=0)
    expense_date: str = Field(..., min_length=8, max_length=32)
    payment_mode: str = Field(default="Cash", max_length=32)
    reference_no: str | None = Field(default=None, max_length=64)


class ExpenseOut(BaseModel):
    id: int
    company_id: int
    category: str
    description: str
    amount: float
    expense_date: str
    payment_mode: str
    reference_no: str | None = None

    class Config:
        from_attributes = True


@router.get("/", response_model=list[ExpenseOut])
def list_expenses(
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    return (
        db.query(Expense)
        .filter(Expense.company_id == company.id)
        .order_by(Expense.expense_date.desc(), Expense.id.desc())
        .all()
    )


@router.post("/", response_model=ExpenseOut, status_code=201)
def create_expense(
    payload: ExpenseIn,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    row = Expense(
        company_id=company.id,
        category=payload.category.strip() or "Other",
        description=payload.description.strip(),
        amount=payload.amount,
        expense_date=payload.expense_date.strip(),
        payment_mode=payload.payment_mode.strip() or "Cash",
        reference_no=payload.reference_no.strip() if payload.reference_no else None,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.delete("/{expense_id}", status_code=204)
def delete_expense(
    expense_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    row = db.query(Expense).filter(Expense.id == expense_id, Expense.company_id == company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Expense not found")
    db.delete(row)
    db.commit()
