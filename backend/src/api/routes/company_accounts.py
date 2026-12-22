from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from src.api.deps import get_tenant_db, get_current_user, require_company_role
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.company_account import CompanyAccount
from src.models.user import User, UserRole
from src.schemas.company_account import CompanyAccountCreate, CompanyAccountOut, CompanyAccountUpdate
from src.api.deps import get_active_company

router = APIRouter()


@router.post("", response_model=CompanyAccountOut, include_in_schema=False)
@router.post("/", response_model=CompanyAccountOut)
def create_company_account(
    payload: CompanyAccountCreate,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    account = CompanyAccount(
        company_id=active_company.id,
        account_type=payload.account_type,
        display_name=payload.display_name,
        bank_name=payload.bank_name.strip() if payload.bank_name else None,
        branch_name=payload.branch_name.strip() if payload.branch_name else None,
        account_name=payload.account_name.strip() if payload.account_name else None,
        account_number=payload.account_number.strip() if payload.account_number else None,
        ifsc_code=payload.ifsc_code.strip().upper() if payload.ifsc_code else None,
        # Cash accounts never collect by UPI, so they never carry an address --
        # the same rule display_on_invoice follows on the line below.
        upi_vpa=(payload.upi_vpa or None) if payload.account_type == "bank" else None,
        display_on_invoice=payload.display_on_invoice if payload.account_type == "bank" else False,
        opening_balance=payload.opening_balance,
        is_active=payload.is_active,
        created_by=current_user.id,
        updated_at=datetime.utcnow(),
    )
    db.add(account)
    db.commit()
    db.refresh(account)
    return account


@router.get("", response_model=list[CompanyAccountOut], include_in_schema=False)
@router.get("/", response_model=list[CompanyAccountOut])
def list_company_accounts(
    include_inactive: bool = Query(False),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    query = db.query(CompanyAccount).filter(CompanyAccount.company_id == active_company.id)
    if not include_inactive:
        query = query.filter(CompanyAccount.is_active.is_(True))
    return query.order_by(CompanyAccount.display_name.asc(), CompanyAccount.id.asc()).all()


@router.get("/{account_id}/statement")
def get_company_account_statement(
    account_id: int,
    from_date: str | None = Query(None),
    to_date: str | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Return chronological statement & running balance for a Cash/Bank account."""
    from datetime import date as dt_date
    from src.models.payment import Payment
    from src.models.journal_entry import JournalEntry

    account = db.query(CompanyAccount).filter(
        CompanyAccount.id == account_id,
        CompanyAccount.company_id == active_company.id,
    ).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")

    d_from = dt_date.fromisoformat(from_date) if from_date else None
    d_to = dt_date.fromisoformat(to_date) if to_date else None

    rows: list[dict] = []
    payments = (
        db.query(Payment)
        .filter(
            Payment.company_id == active_company.id,
            Payment.account_id == account_id,
            Payment.status == "active",
            Payment.voucher_type != "opening_balance",
        )
        .all()
    )
    for p in payments:
        p_date = p.date.date() if hasattr(p.date, "date") else p.date
        if d_from and p_date and p_date < d_from:
            continue
        if d_to and p_date and p_date > d_to:
            continue
        amt = float(p.amount or 0)
        is_inflow = p.voucher_type == "receipt"
        rows.append({
            "date": p_date.isoformat() if p_date else "",
            "voucher_type": p.voucher_type,
            "reference": p.payment_number or f"PAY-{p.id}",
            "description": p.notes or f"{p.voucher_type.title()} ({p.mode or 'cash'})",
            "credit": amt if is_inflow else 0.0,
            "debit": amt if not is_inflow else 0.0,
        })

    journals = (
        db.query(JournalEntry)
        .filter(JournalEntry.company_id == active_company.id)
        .all()
    )
    acc_name_lower = (account.display_name or "").strip().lower()
    for je in journals:
        raw_date = str(je.entry_date or "").strip()[:10]
        try:
            je_date = dt_date.fromisoformat(raw_date) if raw_date else None
        except ValueError:
            je_date = None
        if d_from and je_date and je_date < d_from:
            continue
        if d_to and je_date and je_date > d_to:
            continue
        dr_lower = str(je.debit_account or "").strip().lower()
        cr_lower = str(je.credit_account or "").strip().lower()
        amt = float(je.amount or 0)
        if dr_lower == acc_name_lower:
            rows.append({
                "date": raw_date,
                "voucher_type": je.entry_type or "contra",
                "reference": je.voucher_number or f"JRN-{je.id}",
                "description": je.narration or f"Transfer from {je.credit_account}",
                "credit": amt,
                "debit": 0.0,
            })
        if cr_lower == acc_name_lower:
            rows.append({
                "date": raw_date,
                "voucher_type": je.entry_type or "contra",
                "reference": je.voucher_number or f"JRN-{je.id}",
                "description": je.narration or f"Transfer to {je.debit_account}",
                "credit": 0.0,
                "debit": amt,
            })

    rows.sort(key=lambda r: (r["date"], r["reference"]))
    opening = float(account.opening_balance or 0)
    running = opening
    total_in = 0.0
    total_out = 0.0
    for r in rows:
        total_in += r["credit"]
        total_out += r["debit"]
        running = round(running + r["credit"] - r["debit"], 2)
        r["balance"] = running

    return {
        "account_id": account.id,
        "display_name": account.display_name,
        "account_type": account.account_type,
        "opening_balance": round(opening, 2),
        "total_inflow": round(total_in, 2),
        "total_outflow": round(total_out, 2),
        "closing_balance": round(running, 2),
        "entries": rows,
    }


@router.get("/{account_id}", response_model=CompanyAccountOut)
def get_company_account(
    account_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    account = db.query(CompanyAccount).filter(
        CompanyAccount.id == account_id,
        CompanyAccount.company_id == active_company.id,
    ).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    return account


@router.put("/{account_id}", response_model=CompanyAccountOut)
def update_company_account(
    account_id: int,
    payload: CompanyAccountUpdate,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    account = db.query(CompanyAccount).filter(
        CompanyAccount.id == account_id,
        CompanyAccount.company_id == active_company.id,
    ).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")

    if payload.account_type is not None:
        account.account_type = payload.account_type
        if account.account_type == "cash":
            account.display_on_invoice = False
            account.upi_vpa = None
    if payload.display_name is not None:
        account.display_name = payload.display_name
    if payload.bank_name is not None:
        account.bank_name = payload.bank_name.strip() or None
    if payload.branch_name is not None:
        account.branch_name = payload.branch_name.strip() or None
    if payload.account_name is not None:
        account.account_name = payload.account_name.strip() or None
    if payload.account_number is not None:
        account.account_number = payload.account_number.strip() or None
    if payload.ifsc_code is not None:
        account.ifsc_code = payload.ifsc_code.strip().upper() or None
    if payload.upi_vpa is not None:
        account.upi_vpa = (payload.upi_vpa or None) if account.account_type == "bank" else None
    if payload.display_on_invoice is not None:
        account.display_on_invoice = payload.display_on_invoice if account.account_type == "bank" else False
    if payload.opening_balance is not None:
        account.opening_balance = payload.opening_balance
    if payload.is_active is not None:
        account.is_active = payload.is_active

    account.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(account)
    return account


@router.delete("/{account_id}")
def deactivate_company_account(
    account_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    account = db.query(CompanyAccount).filter(
        CompanyAccount.id == account_id,
        CompanyAccount.company_id == active_company.id,
    ).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")

    account.is_active = False
    account.updated_at = datetime.utcnow()
    db.commit()
    return {"message": "Account deactivated"}
