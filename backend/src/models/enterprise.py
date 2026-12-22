"""Enterprise ERP models: Maker-Checker Approvals, Bank Feed Reconciliation, Branch Stock Transfers, and DR Backups."""

from datetime import datetime, timezone

from sqlalchemy import BigInteger, Column, Date, DateTime, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint

from src.db.base import Base


def _utcnow():
    return datetime.now(timezone.utc)


class ApprovalRequest(Base):
    __tablename__ = "approval_requests"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    entity_type = Column(String(40), nullable=False)  # purchase_order | credit_note | journal_entry | invoice_discount
    entity_id = Column(Integer, nullable=True)
    entity_label = Column(String(160), nullable=False)
    amount = Column(Numeric(14, 2), nullable=False, default=0)
    status = Column(String(24), nullable=False, default="pending")  # pending | approved | rejected
    requested_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    reviewed_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    review_note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)


class BankFeedTransaction(Base):
    __tablename__ = "bank_feed_transactions"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    account_id = Column(Integer, ForeignKey("company_accounts.id", ondelete="SET NULL"), nullable=True)
    txn_date = Column(Date, nullable=False)
    reference_number = Column(String(120), nullable=True)
    description = Column(String(500), nullable=False)
    amount = Column(Numeric(14, 2), nullable=False)
    txn_type = Column(String(16), nullable=False, default="credit")  # credit | debit
    source = Column(String(24), nullable=False, default="csv")  # csv | razorpayx | upi
    matched_invoice_id = Column(Integer, ForeignKey("invoices.id", ondelete="SET NULL"), nullable=True)
    matched_payment_id = Column(Integer, ForeignKey("payments.id", ondelete="SET NULL"), nullable=True)
    status = Column(String(24), nullable=False, default="unmatched")  # unmatched | matched | ignored
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)


class BranchStockTransfer(Base):
    __tablename__ = "branch_stock_transfers"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    from_branch_id = Column(Integer, ForeignKey("company_branches.id", ondelete="CASCADE"), nullable=False)
    to_branch_id = Column(Integer, ForeignKey("company_branches.id", ondelete="CASCADE"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    quantity = Column(Numeric(14, 3), nullable=False)
    notes = Column(String(300), nullable=True)
    status = Column(String(24), nullable=False, default="completed")
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)


class BackupSnapshotLog(Base):
    __tablename__ = "backup_snapshot_logs"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="SET NULL"), nullable=True, index=True)
    storage_target = Column(String(24), nullable=False, default="r2")  # r2 | b2 | local
    object_key = Column(String(500), nullable=False)
    size_bytes = Column(BigInteger, nullable=False, default=0)
    status = Column(String(24), nullable=False, default="completed")
    checksum_sha256 = Column(String(64), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)


class BranchProductStock(Base):
    __tablename__ = "branch_product_stocks"
    __table_args__ = (
        UniqueConstraint("branch_id", "product_id", name="uq_branch_product_stock"),
    )

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("company_branches.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    quantity = Column(Numeric(14, 3), nullable=False, default=0)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class InvoiceAuditLog(Base):
    __tablename__ = "invoice_audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    invoice_id = Column(Integer, ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    previous_status = Column(String(32), nullable=True)
    new_status = Column(String(32), nullable=False)
    ip_address = Column(String(64), nullable=True)
    notes = Column(String(300), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
