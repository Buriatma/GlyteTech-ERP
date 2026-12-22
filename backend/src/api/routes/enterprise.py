"""Enterprise ERP routes: Maker-Checker Approvals, Tenant Security (2FA/SSO/IP), Bank Feed Reconciliation, Branch Stock Transfers, GSP Settings, DR Backups."""

from __future__ import annotations

import base64
import csv
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
import hashlib
import hmac
import io
import json
import os
import secrets
import struct
import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, get_current_user, get_db, get_tenant_db, require_company_role
from src.core.security import decrypt_value, encrypt_value
from src.models.branch import CompanyBranch
from src.models.company import CompanyProfile
from src.models.enterprise import (
    ApprovalRequest,
    BackupSnapshotLog,
    BankFeedTransaction,
    BranchProductStock,
    BranchStockTransfer,
)
from src.models.invoice import Invoice
from src.models.payment import Payment, PaymentInvoiceAllocation
from src.models.product import Product
from src.models.user import User, UserRole

router = APIRouter()


# ---------------------------------------------------------------------------
# RFC 6238 TOTP Helpers (zero external deps, Google Authenticator compatible)
# ---------------------------------------------------------------------------
def _generate_totp_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def _totp_code(secret_b32: str, counter: int) -> str:
    padded = secret_b32.upper() + "=" * ((8 - len(secret_b32) % 8) % 8)
    key = base64.b32decode(padded, casefold=True)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1_000_000
    return f"{code_int:06d}"


def _verify_totp(secret_b32: str, token: str, window: int = 1) -> bool:
    clean = "".join(ch for ch in (token or "") if ch.isdigit())
    if len(clean) != 6:
        return False
    now_step = int(time.time() // 30)
    for delta in range(-window, window + 1):
        if hmac.compare_digest(_totp_code(secret_b32, now_step + delta), clean):
            return True
    return False


# ---------------------------------------------------------------------------
# 1. GSP / Live E-Invoice Settings
# ---------------------------------------------------------------------------
class GspSettingsPayload(BaseModel):
    gsp_provider: str | None = Field(default=None, max_length=40)
    gsp_username: str | None = Field(default=None, max_length=120)
    gsp_password: str | None = Field(default=None, max_length=255)
    gsp_client_id: str | None = Field(default=None, max_length=120)
    gsp_client_secret: str | None = Field(default=None, max_length=255)
    gsp_sandbox: bool = True


@router.get("/gsp-settings")
def get_gsp_settings(
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    return {
        "gsp_provider": company.gsp_provider or "sandbox_demo",
        "gsp_username": company.gsp_username or "",
        "has_password": bool(company.gsp_password_enc),
        "gsp_client_id": company.gsp_client_id or "",
        "has_client_secret": bool(company.gsp_client_secret_enc),
        "gsp_sandbox": bool(getattr(company, "gsp_sandbox", True)),
    }


@router.put("/gsp-settings")
def update_gsp_settings(
    payload: GspSettingsPayload,
    _: User = Depends(require_company_role(UserRole.admin)),
    company: CompanyProfile = Depends(get_active_company),
    db: Session = Depends(get_db),
):
    c = db.query(CompanyProfile).filter(CompanyProfile.id == company.id).first()
    if c is None:
        raise HTTPException(status_code=404, detail="Company not found")
    c.gsp_provider = (payload.gsp_provider or "").strip() or None
    c.gsp_username = (payload.gsp_username or "").strip() or None
    if payload.gsp_password:
        c.gsp_password_enc = encrypt_value(payload.gsp_password)
    c.gsp_client_id = (payload.gsp_client_id or "").strip() or None
    if payload.gsp_client_secret:
        c.gsp_client_secret_enc = encrypt_value(payload.gsp_client_secret)
    c.gsp_sandbox = payload.gsp_sandbox
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# 2. Maker-Checker Approval Workflows
# ---------------------------------------------------------------------------
class ApprovalSettingsPayload(BaseModel):
    maker_checker_enabled: bool = False
    approval_threshold_amount: float = Field(default=50000, ge=0)


class ApprovalCreateRequest(BaseModel):
    entity_type: Literal["purchase_order", "credit_note", "journal_entry", "invoice_discount"]
    entity_id: int | None = None
    entity_label: str = Field(min_length=1, max_length=160)
    amount: float = Field(ge=0)


class ApprovalDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected"]
    review_note: str | None = Field(default=None, max_length=500)


@router.get("/approval-settings")
def get_approval_settings(
    _: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    return {
        "maker_checker_enabled": bool(getattr(company, "maker_checker_enabled", False)),
        "approval_threshold_amount": float(getattr(company, "approval_threshold_amount", 50000) or 50000),
    }


@router.put("/approval-settings")
def update_approval_settings(
    payload: ApprovalSettingsPayload,
    _: User = Depends(require_company_role(UserRole.admin)),
    company: CompanyProfile = Depends(get_active_company),
    db: Session = Depends(get_db),
):
    c = db.query(CompanyProfile).filter(CompanyProfile.id == company.id).first()
    if c is None:
        raise HTTPException(status_code=404, detail="Company not found")
    c.maker_checker_enabled = payload.maker_checker_enabled
    c.approval_threshold_amount = payload.approval_threshold_amount
    db.commit()
    return {"ok": True}


@router.get("/approvals")
def list_approvals(
    status: str | None = Query(default=None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    q = db.query(ApprovalRequest).filter(ApprovalRequest.company_id == company.id)
    if status:
        q = q.filter(ApprovalRequest.status == status)
    rows = q.order_by(ApprovalRequest.id.desc()).limit(100).all()
    return {
        "items": [
            {
                "id": r.id,
                "entity_type": r.entity_type,
                "entity_id": r.entity_id,
                "entity_label": r.entity_label,
                "amount": float(r.amount or 0),
                "status": r.status,
                "requested_by_user_id": r.requested_by_user_id,
                "reviewed_by_user_id": r.reviewed_by_user_id,
                "review_note": r.review_note,
                "created_at": r.created_at,
                "reviewed_at": r.reviewed_at,
            }
            for r in rows
        ]
    }


@router.post("/approvals")
def create_approval_request(
    payload: ApprovalCreateRequest,
    db: Session = Depends(get_tenant_db),
    user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    row = ApprovalRequest(
        company_id=company.id,
        entity_type=payload.entity_type,
        entity_id=payload.entity_id,
        entity_label=payload.entity_label.strip(),
        amount=payload.amount,
        status="pending",
        requested_by_user_id=user.id,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"ok": True, "id": row.id, "status": row.status}


@router.post("/approvals/{approval_id}/decision")
def decide_approval_request(
    approval_id: int,
    payload: ApprovalDecisionRequest,
    db: Session = Depends(get_tenant_db),
    user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    row = (
        db.query(ApprovalRequest)
        .filter(ApprovalRequest.id == approval_id, ApprovalRequest.company_id == company.id)
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Approval request not found")
    if row.requested_by_user_id == user.id and payload.decision == "approved":
        raise HTTPException(status_code=400, detail="Maker-Checker violation: requester cannot approve own request")
    row.status = payload.decision
    row.reviewed_by_user_id = user.id
    row.review_note = payload.review_note
    row.reviewed_at = datetime.now(timezone.utc)
    db.commit()
    return {"ok": True, "id": row.id, "status": row.status}


# ---------------------------------------------------------------------------
# 3. Enterprise Tenant Security (TOTP 2FA, SSO, IP Allowlist)
# ---------------------------------------------------------------------------
class SecuritySettingsPayload(BaseModel):
    require_2fa: bool = False
    ip_allowlist: str | None = Field(default=None, max_length=1000)
    sso_provider: str | None = Field(default=None, max_length=40)
    sso_issuer_url: str | None = Field(default=None, max_length=500)
    sso_client_id: str | None = Field(default=None, max_length=255)
    sso_client_secret: str | None = Field(default=None, max_length=255)
    sso_enabled: bool = False


class TotpVerifyPayload(BaseModel):
    code: str = Field(min_length=6, max_length=10)


@router.get("/security-settings")
def get_security_settings(
    user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    return {
        "require_2fa": bool(getattr(company, "require_2fa", False)),
        "ip_allowlist": getattr(company, "ip_allowlist", None) or "",
        "sso_provider": getattr(company, "sso_provider", None) or "",
        "sso_issuer_url": getattr(company, "sso_issuer_url", None) or "",
        "sso_client_id": getattr(company, "sso_client_id", None) or "",
        "has_sso_secret": bool(getattr(company, "sso_client_secret_enc", None)),
        "sso_enabled": bool(getattr(company, "sso_enabled", False)),
        "user_totp_enabled": bool(getattr(user, "totp_enabled", False)),
    }


@router.put("/security-settings")
def update_security_settings(
    payload: SecuritySettingsPayload,
    _: User = Depends(require_company_role(UserRole.admin)),
    company: CompanyProfile = Depends(get_active_company),
    db: Session = Depends(get_db),
):
    c = db.query(CompanyProfile).filter(CompanyProfile.id == company.id).first()
    if c is None:
        raise HTTPException(status_code=404, detail="Company not found")
    c.require_2fa = payload.require_2fa
    c.ip_allowlist = (payload.ip_allowlist or "").strip() or None
    c.sso_provider = (payload.sso_provider or "").strip() or None
    c.sso_issuer_url = (payload.sso_issuer_url or "").strip() or None
    c.sso_client_id = (payload.sso_client_id or "").strip() or None
    if payload.sso_client_secret:
        c.sso_client_secret_enc = encrypt_value(payload.sso_client_secret)
    c.sso_enabled = payload.sso_enabled
    db.commit()
    return {"ok": True}


@router.post("/2fa/setup")
def setup_totp_2fa(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db_user = db.query(User).filter(User.id == user.id).first()
    if db_user is None:
        raise HTTPException(status_code=404, detail="User not found")
    secret = _generate_totp_secret()
    db_user.totp_secret_enc = encrypt_value(secret)
    db.commit()
    otpauth_uri = f"otpauth://totp/GlyteTech-ERP:{db_user.email}?secret={secret}&issuer=GlyteTech-ERP"
    return {"secret": secret, "otpauth_uri": otpauth_uri}


@router.post("/2fa/verify")
def verify_totp_2fa(
    payload: TotpVerifyPayload,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db_user = db.query(User).filter(User.id == user.id).first()
    if db_user is None or not db_user.totp_secret_enc:
        raise HTTPException(status_code=400, detail="Run 2FA setup first")
    secret = decrypt_value(db_user.totp_secret_enc)
    if not _verify_totp(secret, payload.code):
        raise HTTPException(status_code=400, detail="Invalid 6-digit TOTP code")
    db_user.totp_enabled = True
    db.commit()
    return {"ok": True, "totp_enabled": True}


@router.post("/2fa/disable")
def disable_totp_2fa(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db_user = db.query(User).filter(User.id == user.id).first()
    if db_user is None:
        raise HTTPException(status_code=404, detail="User not found")
    db_user.totp_enabled = False
    db_user.totp_secret_enc = None
    db.commit()
    return {"ok": True, "totp_enabled": False}


# ---------------------------------------------------------------------------
# 4. Bank Feed & UPI Auto-Reconciliation
# ---------------------------------------------------------------------------
class BankFeedCsvImportRequest(BaseModel):
    csv_text: str = Field(min_length=1)
    source: Literal["csv", "razorpayx", "upi"] = "csv"


@router.get("/bank-feed")
def list_bank_feed(
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    rows = (
        db.query(BankFeedTransaction)
        .filter(BankFeedTransaction.company_id == company.id)
        .order_by(BankFeedTransaction.txn_date.desc(), BankFeedTransaction.id.desc())
        .limit(200)
        .all()
    )
    return {
        "items": [
            {
                "id": r.id,
                "txn_date": r.txn_date.isoformat(),
                "reference_number": r.reference_number,
                "description": r.description,
                "amount": float(r.amount or 0),
                "txn_type": r.txn_type,
                "source": r.source,
                "matched_invoice_id": r.matched_invoice_id,
                "matched_payment_id": r.matched_payment_id,
                "status": r.status,
            }
            for r in rows
        ]
    }


@router.post("/bank-feed/import-csv")
def import_bank_feed_csv(
    payload: BankFeedCsvImportRequest,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    reader = csv.DictReader(io.StringIO(payload.csv_text.strip()))
    imported = 0
    for row in reader:
        raw_date = (row.get("date") or row.get("txn_date") or "").strip()
        try:
            txn_dt = date.fromisoformat(raw_date[:10]) if raw_date else date.today()
        except ValueError:
            txn_dt = date.today()
        raw_amt = (row.get("amount") or "0").replace(",", "").strip()
        try:
            amt = abs(float(raw_amt))
        except ValueError:
            continue
        if amt <= 0:
            continue
        txn_type = (row.get("type") or row.get("txn_type") or "credit").strip().lower()
        if txn_type not in ("credit", "debit"):
            txn_type = "credit"
        db.add(
            BankFeedTransaction(
                company_id=company.id,
                txn_date=txn_dt,
                reference_number=(row.get("reference") or row.get("reference_number") or "")[:120] or None,
                description=(row.get("description") or "Bank transaction")[:500],
                amount=amt,
                txn_type=txn_type,
                source=payload.source,
                status="unmatched",
            )
        )
        imported += 1
    db.commit()
    return {"ok": True, "imported": imported}


@router.post("/bank-feed/auto-reconcile")
def auto_reconcile_bank_feed(
    db: Session = Depends(get_tenant_db),
    user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    unmatched = (
        db.query(BankFeedTransaction)
        .filter(
            BankFeedTransaction.company_id == company.id,
            BankFeedTransaction.status == "unmatched",
            BankFeedTransaction.txn_type == "credit",
        )
        .all()
    )
    open_invoices = (
        db.query(Invoice)
        .filter(
            Invoice.company_id == company.id,
            Invoice.status == "active",
            Invoice.voucher_type == "sales",
        )
        .all()
    )
    # Build remaining balance per invoice
    alloc_rows = (
        db.query(PaymentInvoiceAllocation.invoice_id, func.coalesce(func.sum(PaymentInvoiceAllocation.allocated_amount), 0))
        .join(Payment, Payment.id == PaymentInvoiceAllocation.payment_id)
        .filter(Payment.company_id == company.id, Payment.status == "active")
        .group_by(PaymentInvoiceAllocation.invoice_id)
        .all()
    )
    paid_map = {int(inv_id): float(amt or 0) for inv_id, amt in alloc_rows}

    matched_count = 0
    for txn in unmatched:
        txn_amt = float(txn.amount or 0)
        desc_upper = (txn.description or "").upper()
        ref_upper = (txn.reference_number or "").upper()
        best_inv = None
        for inv in open_invoices:
            due = round(float(inv.total_amount or 0) - paid_map.get(inv.id, 0.0), 2)
            if due <= 0.01:
                continue
            inv_no = (inv.invoice_number or "").upper()
            if inv_no and (inv_no in desc_upper or inv_no in ref_upper):
                best_inv = inv
                break
            if abs(due - txn_amt) <= 1.0:
                best_inv = inv
                break
        if best_inv is not None and best_inv.ledger_id:
            payment = Payment(
                company_id=company.id,
                ledger_id=best_inv.ledger_id,
                voucher_type="receipt",
                payment_number=f"RECON-{txn.id}",
                payment_date=datetime.combine(txn.txn_date, datetime.min.time()),
                amount=txn_amt,
                mode="bank_transfer",
                reference_number=txn.reference_number or f"BANK-{txn.id}",
                notes=f"Auto-reconciled from {txn.source}: {txn.description[:120]}",
                status="active",
                created_by=user.id,
            )
            db.add(payment)
            db.flush()
            db.add(
                PaymentInvoiceAllocation(
                    payment_id=payment.id,
                    invoice_id=best_inv.id,
                    allocated_amount=min(txn_amt, float(best_inv.total_amount or txn_amt)),
                )
            )
            paid_map[best_inv.id] = paid_map.get(best_inv.id, 0.0) + txn_amt
            txn.matched_invoice_id = best_inv.id
            txn.matched_payment_id = payment.id
            txn.status = "matched"
            matched_count += 1
    db.commit()
    return {"ok": True, "matched": matched_count}


@router.post("/bank-feed/{txn_id}/ignore")
def ignore_bank_feed_txn(
    txn_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    txn = (
        db.query(BankFeedTransaction)
        .filter(BankFeedTransaction.id == txn_id, BankFeedTransaction.company_id == company.id)
        .first()
    )
    if txn is None:
        raise HTTPException(status_code=404, detail="Transaction not found")
    txn.status = "ignored"
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# 5. Branch-Wise Stock Transfers
# ---------------------------------------------------------------------------
class StockTransferCreateRequest(BaseModel):
    from_branch_id: int
    to_branch_id: int
    product_id: int
    quantity: float = Field(gt=0)
    notes: str | None = Field(default=None, max_length=300)


@router.get("/stock-transfers")
def list_stock_transfers(
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    rows = (
        db.query(BranchStockTransfer)
        .filter(BranchStockTransfer.company_id == company.id)
        .order_by(BranchStockTransfer.id.desc())
        .limit(100)
        .all()
    )
    return {
        "items": [
            {
                "id": r.id,
                "from_branch_id": r.from_branch_id,
                "to_branch_id": r.to_branch_id,
                "product_id": r.product_id,
                "quantity": float(r.quantity or 0),
                "notes": r.notes,
                "status": r.status,
                "created_at": r.created_at,
            }
            for r in rows
        ]
    }


def _adjust_branch_stock(
    db: Session,
    company_id: int,
    branch_id: int,
    product_id: int,
    delta_qty: float | Decimal,
) -> BranchProductStock:
    stock = (
        db.query(BranchProductStock)
        .filter(
            BranchProductStock.company_id == company_id,
            BranchProductStock.branch_id == branch_id,
            BranchProductStock.product_id == product_id,
        )
        .with_for_update()
        .first()
    )
    if stock is None:
        stock = BranchProductStock(
            company_id=company_id,
            branch_id=branch_id,
            product_id=product_id,
            quantity=Decimal("0.000"),
        )
        db.add(stock)
        db.flush()
    current = Decimal(str(stock.quantity or 0))
    delta = Decimal(str(delta_qty))
    stock.quantity = (current + delta).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
    return stock


class BranchStockAdjustRequest(BaseModel):
    branch_id: int
    product_id: int
    quantity_delta: float


@router.get("/branch-stocks")
def list_branch_stocks(
    branch_id: int | None = Query(default=None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    q = db.query(BranchProductStock).filter(BranchProductStock.company_id == company.id)
    if branch_id is not None:
        q = q.filter(BranchProductStock.branch_id == branch_id)
    rows = q.order_by(BranchProductStock.branch_id.asc(), BranchProductStock.product_id.asc()).all()
    branch_names = {
        b.id: f"{b.name} ({b.code})"
        for b in db.query(CompanyBranch).filter(CompanyBranch.company_id == company.id).all()
    }
    product_names = {
        p.id: p.name
        for p in db.query(Product).filter(Product.company_id == company.id).all()
    }
    return {
        "items": [
            {
                "id": r.id,
                "branch_id": r.branch_id,
                "branch_name": branch_names.get(r.branch_id, f"Branch #{r.branch_id}"),
                "product_id": r.product_id,
                "product_name": product_names.get(r.product_id, f"Product #{r.product_id}"),
                "quantity": float(r.quantity or 0),
                "updated_at": r.updated_at,
            }
            for r in rows
        ]
    }


@router.post("/branch-stocks/adjust")
def adjust_branch_stock(
    payload: BranchStockAdjustRequest,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    branch = db.query(CompanyBranch).filter(CompanyBranch.id == payload.branch_id, CompanyBranch.company_id == company.id).first()
    if not branch:
        raise HTTPException(status_code=404, detail="Branch not found")
    prod = db.query(Product).filter(Product.id == payload.product_id, Product.company_id == company.id).first()
    if not prod:
        raise HTTPException(status_code=404, detail="Product not found")
    stock = _adjust_branch_stock(db, company.id, branch.id, prod.id, payload.quantity_delta)
    db.commit()
    db.refresh(stock)
    return {"ok": True, "branch_id": stock.branch_id, "product_id": stock.product_id, "quantity": float(stock.quantity or 0)}


@router.post("/stock-transfers")
def create_stock_transfer(
    payload: StockTransferCreateRequest,
    db: Session = Depends(get_tenant_db),
    user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    if payload.from_branch_id == payload.to_branch_id:
        raise HTTPException(status_code=400, detail="Source and destination branches must differ")
    src = db.query(CompanyBranch).filter(CompanyBranch.id == payload.from_branch_id, CompanyBranch.company_id == company.id).first()
    dst = db.query(CompanyBranch).filter(CompanyBranch.id == payload.to_branch_id, CompanyBranch.company_id == company.id).first()
    if not src or not dst:
        raise HTTPException(status_code=404, detail="Branch not found")
    prod = db.query(Product).filter(Product.id == payload.product_id, Product.company_id == company.id).first()
    if not prod:
        raise HTTPException(status_code=404, detail="Product not found")

    _adjust_branch_stock(db, company.id, src.id, prod.id, -payload.quantity)
    _adjust_branch_stock(db, company.id, dst.id, prod.id, payload.quantity)

    row = BranchStockTransfer(
        company_id=company.id,
        from_branch_id=src.id,
        to_branch_id=dst.id,
        product_id=prod.id,
        quantity=payload.quantity,
        notes=payload.notes,
        status="completed",
        created_by_user_id=user.id,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"ok": True, "id": row.id}


# ---------------------------------------------------------------------------
# 6. DR Backup Snapshots & Prometheus /metrics
# ---------------------------------------------------------------------------
@router.get("/backups/snapshots")
def list_backup_snapshots(
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    company: CompanyProfile = Depends(get_active_company),
):
    rows = (
        db.query(BackupSnapshotLog)
        .filter(BackupSnapshotLog.company_id == company.id)
        .order_by(BackupSnapshotLog.id.desc())
        .limit(30)
        .all()
    )
    return {
        "items": [
            {
                "id": r.id,
                "storage_target": r.storage_target,
                "object_key": r.object_key,
                "size_bytes": int(r.size_bytes or 0),
                "status": r.status,
                "checksum_sha256": r.checksum_sha256,
                "created_at": r.created_at,
            }
            for r in rows
        ]
    }


@router.post("/backups/snapshot")
def create_backup_snapshot(
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    company: CompanyProfile = Depends(get_active_company),
):
    from src.services.object_storage import get_effective_storage_config, put_object

    inv_count = db.query(func.count(Invoice.id)).filter(Invoice.company_id == company.id).scalar() or 0
    prod_count = db.query(func.count(Product.id)).filter(Product.company_id == company.id).scalar() or 0
    manifest = json.dumps(
        {
            "company_id": company.id,
            "company_name": company.name,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "invoices_count": int(inv_count),
            "products_count": int(prod_count),
        },
        indent=2,
    ).encode("utf-8")
    digest = hashlib.sha256(manifest).hexdigest()
    key = f"snapshots/company_{company.id}/snapshot_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}.json"
    target = "r2"
    try:
        cfg = get_effective_storage_config(company)
        if cfg is None:
            raise RuntimeError("No R2/B2 storage configured")
        put_object(cfg, key, manifest, content_type="application/json")
    except Exception:
        target = "local"
        os.makedirs("/tmp/glytetech_snapshots", exist_ok=True)
        with open(f"/tmp/glytetech_snapshots/company_{company.id}_{digest[:12]}.json", "wb") as f:
            f.write(manifest)

    log = BackupSnapshotLog(
        company_id=company.id,
        storage_target=target,
        object_key=key,
        size_bytes=len(manifest),
        status="completed",
        checksum_sha256=digest,
    )
    db.add(log)
    db.commit()
    db.refresh(log)
    return {
        "ok": True,
        "id": log.id,
        "storage_target": log.storage_target,
        "object_key": log.object_key,
        "size_bytes": log.size_bytes,
        "checksum_sha256": log.checksum_sha256,
    }


@router.get("/prometheus-metrics", response_class=PlainTextResponse, include_in_schema=False)
def prometheus_metrics(db: Session = Depends(get_db)):
    companies = db.query(func.count(CompanyProfile.id)).scalar() or 0
    invoices = db.query(func.count(Invoice.id)).scalar() or 0
    pending_approvals = db.query(func.count(ApprovalRequest.id)).filter(ApprovalRequest.status == "pending").scalar() or 0
    unmatched_bank = db.query(func.count(BankFeedTransaction.id)).filter(BankFeedTransaction.status == "unmatched").scalar() or 0
    lines = [
        "# HELP glytetech_companies_total Total registered tenant companies",
        "# TYPE glytetech_companies_total gauge",
        f"glytetech_companies_total {int(companies)}",
        "# HELP glytetech_invoices_total Total invoices across shared database",
        "# TYPE glytetech_invoices_total gauge",
        f"glytetech_invoices_total {int(invoices)}",
        "# HELP glytetech_approvals_pending Pending Maker-Checker approval requests",
        "# TYPE glytetech_approvals_pending gauge",
        f"glytetech_approvals_pending {int(pending_approvals)}",
        "# HELP glytetech_bank_feed_unmatched Unmatched bank feed transactions",
        "# TYPE glytetech_bank_feed_unmatched gauge",
        f"glytetech_bank_feed_unmatched {int(unmatched_bank)}",
    ]
    return "\n".join(lines) + "\n"
