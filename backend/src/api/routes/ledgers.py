import calendar
import csv
import logging
import re
from dataclasses import dataclass
from datetime import date, datetime, time, timezone
from decimal import Decimal
from io import BytesIO, StringIO
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import case, func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from src.services.pdf_paper import ReportPaper, page_css, render_pdf, resolve_paper

from src.api.deps import get_tenant_db, get_active_company, get_current_user, require_company_role
from src.api.pagination import MAX_PAGE
from src.api.search import contains_pattern
from src.core.analytics import distinct_id_for, track
from src.db.session import get_db
from src.models.buyer import Buyer as Ledger
from src.models.company import CompanyProfile
from src.models.credit_note import CreditNote, CreditNoteItem
from src.models.invoice import Invoice
from src.models.invoice import InvoiceItem
from src.models.ledger_address import LedgerAddress
from src.models.payment import Payment, PaymentInvoiceAllocation
from src.models.product import Product
from src.models.quotation import Quotation
from src.models.delivery_challan import DeliveryChallan
from src.models.user import User, UserRole
from src.schemas.invoice import OutstandingInvoiceOut
from src.schemas.ledger import LedgerDeletePreviewOut, LedgerDeleteWithEntriesOut, LedgerEntryCountsOut
from src.schemas.ledger import DayBookEntry, DayBookOut, GstinLookupOut, Gstr1B2BInvoice, Gstr1CategorySummary, Gstr1DocSummary, Gstr1HsnSummaryItem, Gstr1JsonExport, Gstr1Summary, Gstr1ValidationError, Gstr1ValidationResult, LedgerCreate, LedgerOut, LedgerStatementEntry, LedgerStatementInvoiceAllocation, LedgerStatementOut, PaginatedLedgerOut, TaxLedgerEntry, TaxLedgerOut, TaxLedgerTotals, TaxLiability, TaxLiabilityBucket
from src.schemas.ledger_address import LedgerAddressCreate, LedgerAddressOut, LedgerAddressUpdate
from src.services.credit_note_reporting import get_credit_note_ledger_summary
from src.services.ledger_deletion import delete_ledger_with_entries, ledger_has_documents, preview_ledger_deletion
from src.services.credit_note_deadline import section34_warning
from src.services.financial_year import get_active_fy
from src.services.gst_returns.setoff import compute_setoff
from src.services.gst_returns.classification import gstin_problem
from src.services.invoice_payments import auto_allocate_outstanding_invoices, build_invoice_payment_summaries, get_outstanding_invoices_for_ledger
# _build_statement_html is re-exported for src.api.routes.email, which imports it
# from here; the statement PDF itself is now rendered by src.services.share_documents.
from src.services.pdf_templates import _build_day_book_html, _build_statement_html  # noqa: F401
from src.services.pdf_templates.builders import _e
from src.services.share_documents import get_ledger as get_shared_ledger, render_statement_pdf
from src.services.gst_tax_service import b2cl_limit, gstr1_section, india_now, invoice_filing_pos, is_b2cl_invoice, is_interstate_pos, needs_place_of_supply
from src.services.uqc import hsn_uqc
from src.core.validation import GSTIN_REGEX, GSTR1_DOCUMENT_NUMBER_RULE, HSN_SAC_REGEX, is_gst_rate_slab, is_gstr1_document_number, is_known_hsn_sac
from src.services.company_access import company_scope, legacy_default_company

logger = logging.getLogger(__name__)

router = APIRouter()


@dataclass
class LedgerStatementData:
    opening_balance: float
    period_debit: float
    period_credit: float
    closing_balance: float
    entries: list[LedgerStatementEntry]


def filter_ledger_statement_data(
    statement_data: LedgerStatementData,
    *,
    exclude_keys: str | None = None,
    entry_type: str | None = None,
    hide_invoices: bool = False,
    hide_payments: bool = False,
    search: str | None = None,
) -> LedgerStatementData:
    """Filter statement entries by visibility toggles, excluded keys, type, and search."""
    excluded = {
        k.strip() for k in (exclude_keys or "").split(",") if k.strip()
    }
    normalized_type = (entry_type or "").strip().lower()
    q = (search or "").strip().lower()

    if not excluded and not hide_invoices and not hide_payments and normalized_type in ("", "all") and not q:
        return statement_data

    filtered_entries: list[LedgerStatementEntry] = []
    for entry in statement_data.entries:
        key = f"{entry.entry_type}:{entry.entry_id}"
        if key in excluded:
            continue
        if hide_invoices and entry.entry_type == "invoice":
            continue
        if hide_payments and entry.entry_type == "payment":
            continue
        vtype = (entry.voucher_type or entry.entry_type or "").lower()
        if normalized_type not in ("", "all") and normalized_type not in vtype:
            continue
        if q:
            hay = " ".join(
                str(part)
                for part in (
                    entry.reference_number,
                    entry.voucher_type,
                    entry.particulars,
                    entry.notes,
                    entry.payment_reference,
                    entry.account_display_name,
                )
                if part
            ).lower()
            if q not in hay:
                continue
        filtered_entries.append(entry)

    period_debit = round(sum(float(e.debit or 0) for e in filtered_entries), 2)
    period_credit = round(sum(float(e.credit or 0) for e in filtered_entries), 2)
    closing_balance = round(float(statement_data.opening_balance) + period_debit - period_credit, 2)
    return LedgerStatementData(
        opening_balance=statement_data.opening_balance,
        period_debit=period_debit,
        period_credit=period_credit,
        closing_balance=closing_balance,
        entries=filtered_entries,
    )


@dataclass
class DayBookData:
  total_debit: float
  total_credit: float
  entries: list[DayBookEntry]


def _make_aware(dt: datetime) -> datetime:
    """Ensure a datetime is timezone-aware (UTC) for consistent sorting."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _entry_order(entry) -> tuple:
    """Sort key for a report's entries: by day, with a day's credit notes last."""
    # A note is dated at midnight, so its time would put it ahead of the invoice
    # it reverses whenever both fall on one day.
    moment = _make_aware(entry.date)
    return moment.date(), entry.entry_type == "credit_note", moment


def _active_invoices_query(db: Session, company_id: int | None = None):
  query = db.query(Invoice).filter(Invoice.status == "active")
  if company_id is not None:
    query = query.filter(company_scope(Invoice.company_id, company_id))
  return query


def _active_payments_query(db: Session, company_id: int | None = None):
  query = db.query(Payment).filter(Payment.status == "active")
  if company_id is not None:
    query = query.filter(company_scope(Payment.company_id, company_id))
  return query


def _get_opening_balance_payment(db: Session, ledger_id: int, company_id: int | None = None) -> Payment | None:
  query = (
    db.query(Payment)
    .filter(
      Payment.ledger_id == ledger_id,
      Payment.voucher_type == "opening_balance",
      Payment.status == "active",
    )
  )
  if company_id is not None:
    query = query.filter(company_scope(Payment.company_id, company_id))
  return query.first()


def _serialize_ledger(db: Session, ledger: Ledger, company_id: int | None = None) -> LedgerOut:
  opening_balance_payment = _get_opening_balance_payment(db, ledger.id, company_id=company_id)
  return LedgerOut(
    id=ledger.id,
    name=ledger.name,
    contact_person=getattr(ledger, "contact_person", None),
    address=ledger.address,
    gst=ledger.gst,
    pan=ledger.pan,
    party_type=ledger.party_type,
    account_type=ledger.account_type or "both",
    customer_segment=getattr(ledger, "customer_segment", None),
    tcs_declaration_received=bool(ledger.tcs_declaration_received),
    opening_balance=float(opening_balance_payment.amount) if opening_balance_payment else None,
    phone_number=ledger.phone_number,
    email=ledger.email,
    website=ledger.website,
    bank_name=ledger.bank_name,
    branch_name=ledger.branch_name,
    account_name=ledger.account_name,
    account_number=ledger.account_number,
    ifsc_code=ledger.ifsc_code,
  )


def _default_opening_balance_date(db: Session, company_id: int | None = None) -> tuple[datetime, int | None]:
  active_fy = get_active_fy(db, company_id=company_id)
  if active_fy is not None:
    return datetime.combine(active_fy.start_date, time.min), active_fy.id
  return india_now(), None


def _sync_opening_balance(
  db: Session,
  ledger_id: int,
  opening_balance: float | None,
  current_user_id: int,
  company_id: int | None = None,
) -> None:
  existing = _get_opening_balance_payment(db, ledger_id, company_id=company_id)
  normalized = None if opening_balance is None or opening_balance == 0 else float(opening_balance)

  if normalized is None:
    if existing is not None:
      db.delete(existing)
    return

  if existing is not None:
    existing.amount = normalized
    return

  opening_date, fy_id = _default_opening_balance_date(db, company_id=company_id)
  db.add(Payment(
    ledger_id=ledger_id,
    company_id=company_id,
    voucher_type="opening_balance",
    amount=normalized,
    date=opening_date,
    payment_number=None,
    financial_year_id=fy_id,
    created_by=current_user_id,
    status="active",
  ))


def _format_voucher_label(voucher_type: str) -> str:
  return voucher_type.replace("_", " ").title()


def _payment_debit_credit(payment: Payment) -> tuple[float, float]:
  amount = float(payment.amount)
  if payment.voucher_type == "payment":
    return amount, 0.0
  if payment.voucher_type == "receipt":
    return 0.0, amount
  if payment.voucher_type == "opening_balance":
    if amount > 0:
      return amount, 0.0
    return 0.0, abs(amount)
  return 0.0, 0.0


def _tds_totals_by_ledger(
  db: Session,
  ledger_ids: list[int],
  company_id: int | None = None,
  before: datetime | None = None,
):
  """(ledger_id, TDS on payments, TDS on receipts) on active vouchers."""
  query = (
    _active_payments_query(db, company_id=company_id)
    .join(PaymentInvoiceAllocation, PaymentInvoiceAllocation.payment_id == Payment.id)
    .with_entities(
      Payment.ledger_id,
      func.coalesce(func.sum(case((Payment.voucher_type == "payment", PaymentInvoiceAllocation.tds_amount), else_=0)), 0),
      func.coalesce(func.sum(case((Payment.voucher_type == "receipt", PaymentInvoiceAllocation.tds_amount), else_=0)), 0),
    )
    .filter(Payment.ledger_id.in_(ledger_ids))
    .filter(PaymentInvoiceAllocation.tds_amount > 0)
  )
  if before is not None:
    query = query.filter(Payment.date < before)
  return query.group_by(Payment.ledger_id).all()


def _tds_statement_entry(payment: Payment, allocation: PaymentInvoiceAllocation) -> LedgerStatementEntry:
  """The ledger line for TDS kept back on one invoice of a receipt or payment."""
  tds_amount = float(allocation.tds_amount or 0)
  section = f", s.{allocation.tds_section_ref}" if allocation.tds_section_ref else ""
  invoice_number = allocation.invoice.invoice_number if allocation.invoice else None
  against = f" on {invoice_number}" if invoice_number else ""
  return LedgerStatementEntry(
    entry_id=payment.id,
    entry_type="tds",
    date=payment.date,
    voucher_type="TDS",
    reference_number=payment.payment_number,
    particulars=f"TDS deducted{section}{against}",
    # A receipt's TDS credits the customer; a payment's TDS debits the supplier.
    debit=tds_amount if payment.voucher_type == "payment" else 0.0,
    credit=tds_amount if payment.voucher_type == "receipt" else 0.0,
  )


def _ledger_balances(
  db: Session,
  ledger_ids: list[int],
  company_id: int | None = None,
) -> dict[int, float]:
  """Closing balance (debit - credit) per ledger, to date.

  Mirrors the debit/credit sides of `_build_ledger_statement_data` but as three
  grouped aggregates instead of a per-ledger statement build, so a page of
  ledgers costs a constant number of queries.
  """
  if not ledger_ids:
    return {}

  balances: dict[int, float] = {ledger_id: 0.0 for ledger_id in ledger_ids}

  invoice_rows = (
    _active_invoices_query(db, company_id=company_id)
    .with_entities(
      Invoice.ledger_id,
      func.coalesce(func.sum(case((Invoice.voucher_type == "sales", Invoice.total_amount), else_=0)), 0),
      func.coalesce(func.sum(case((Invoice.voucher_type == "purchase", Invoice.total_amount), else_=0)), 0),
    )
    .filter(Invoice.ledger_id.in_(ledger_ids))
    .group_by(Invoice.ledger_id)
    .all()
  )
  for ledger_id, sales_total, purchase_total in invoice_rows:
    balances[ledger_id] = balances.get(ledger_id, 0.0) + float(sales_total) - float(purchase_total)

  payment_rows = (
    _active_payments_query(db, company_id=company_id)
    .with_entities(
      Payment.ledger_id,
      func.coalesce(func.sum(case((Payment.voucher_type == "payment", Payment.amount), else_=0)), 0),
      func.coalesce(func.sum(case((Payment.voucher_type == "receipt", Payment.amount), else_=0)), 0),
      func.coalesce(func.sum(case((Payment.voucher_type == "opening_balance", Payment.amount), else_=0)), 0),
    )
    .filter(Payment.ledger_id.in_(ledger_ids))
    .group_by(Payment.ledger_id)
    .all()
  )
  for ledger_id, payment_total, receipt_total, opening_total in payment_rows:
    # An opening balance is signed: positive is a debit, negative a credit, so
    # the plain sum already lands on the right side of the balance.
    balances[ledger_id] = balances.get(ledger_id, 0.0) + float(payment_total) - float(receipt_total) + float(opening_total)

  # TDS kept back on receipts credits the customer like cash; TDS we kept back
  # on payments debits the supplier (#768, #770). It is not cash, so it lives on
  # the allocations, not in Payment.amount.
  for ledger_id, payment_tds, receipt_tds in _tds_totals_by_ledger(db, ledger_ids, company_id=company_id):
    balances[ledger_id] = balances.get(ledger_id, 0.0) + float(payment_tds) - float(receipt_tds)

  # A sales note's TCS share (#769) sits outside line_total but reverses TCS the
  # invoice charged, so it credits the customer too; purchase notes carry none.
  credit_note_amount = CreditNoteItem.line_total + func.coalesce(CreditNoteItem.tcs_amount, 0)
  credit_note_rows = (
    db.query(
      CreditNote.ledger_id,
      func.coalesce(func.sum(case((Invoice.voucher_type == "purchase", credit_note_amount), else_=0)), 0),
      func.coalesce(func.sum(case((Invoice.voucher_type != "purchase", credit_note_amount), else_=0)), 0),
    )
    .join(CreditNoteItem, CreditNoteItem.credit_note_id == CreditNote.id)
    .join(Invoice, Invoice.id == CreditNoteItem.invoice_id)
    .filter(CreditNote.status == "active")
    .filter(CreditNote.ledger_id.in_(ledger_ids))
  )
  if company_id is not None:
    credit_note_rows = credit_note_rows.filter(
      company_scope(CreditNote.company_id, company_id)
    )
  for ledger_id, purchase_credit_total, sales_credit_total in credit_note_rows.group_by(CreditNote.ledger_id).all():
    balances[ledger_id] = balances.get(ledger_id, 0.0) + float(purchase_credit_total) - float(sales_credit_total)

  return balances


def _build_day_book_data(
    db: Session,
    from_date: date,
    to_date: date,
    company_id: int | None = None,
  ) -> DayBookData:
    period_start = datetime.combine(from_date, time.min)
    period_end = datetime.combine(to_date, time.max)

    invoices = (
      _active_invoices_query(db, company_id=company_id)
      .filter(Invoice.invoice_date >= period_start)
      .filter(Invoice.invoice_date <= period_end)
      .order_by(Invoice.invoice_date.asc(), Invoice.id.asc())
      .all()
    )

    payments = (
      _active_payments_query(db, company_id=company_id)
      .options(joinedload(Payment.account))
      .filter(Payment.date >= period_start)
      .filter(Payment.date <= period_end)
      .order_by(Payment.date.asc(), Payment.id.asc())
      .all()
    )

    credit_note_summary = get_credit_note_ledger_summary(
      db,
      company_id=company_id,
      created_from=period_start,
      created_to=period_end,
    )

    ledgers_by_id: dict[int, Ledger] = {}
    ledger_ids = {payment.ledger_id for payment in payments if payment.ledger_id is not None}
    if ledger_ids:
      ledger_query = db.query(Ledger).filter(Ledger.id.in_(ledger_ids))
      if company_id is not None:
        ledger_query = ledger_query.filter(company_scope(Ledger.company_id, company_id))
      ledgers_by_id = {ledger.id: ledger for ledger in ledger_query.all()}

    entries: list[DayBookEntry] = []
    for invoice in invoices:
      entries.append(DayBookEntry(
        entry_id=invoice.id,
        entry_type="invoice",
        date=invoice.invoice_date,
        voucher_type=invoice.voucher_type.title(),
        reference_number=invoice.invoice_number,
        ledger_name=invoice.ledger_name or "Unknown ledger",
        particulars=f"{invoice.voucher_type.title()} Invoice #{invoice.id}",
        debit=float(invoice.total_amount) if invoice.voucher_type == "sales" else 0.0,
        credit=float(invoice.total_amount) if invoice.voucher_type == "purchase" else 0.0,
      ))
    for payment in payments:
      debit, credit = _payment_debit_credit(payment)
      if payment.ledger_id is None:
        ledger_name = "Account entry"
      else:
        payment_ledger = ledgers_by_id.get(payment.ledger_id)
        ledger_name = payment_ledger.name if payment_ledger else "Unknown ledger"
      entries.append(DayBookEntry(
        entry_id=payment.id,
        entry_type="payment",
        date=payment.date,
        voucher_type=_format_voucher_label(payment.voucher_type),
        reference_number=payment.payment_number,
        ledger_name=ledger_name,
        particulars=f"{_format_voucher_label(payment.voucher_type)} #{payment.id}" + (f" ({payment.mode})" if payment.mode else ""),
        debit=debit,
        credit=credit,
        account_display_name=payment.account.display_name if payment.account else None,
        account_type=payment.account.account_type if payment.account else None,
      ))
    for credit_note_entry in credit_note_summary.entries:
      entries.append(DayBookEntry(
        entry_id=credit_note_entry.entry_id,
        entry_type="credit_note",
        date=credit_note_entry.date,
        voucher_type=credit_note_entry.voucher_type,
        reference_number=credit_note_entry.credit_note_number,
        ledger_name=credit_note_entry.ledger_name,
        particulars=credit_note_entry.particulars,
        debit=credit_note_entry.debit,
        credit=credit_note_entry.credit,
      ))
    entries.sort(key=_entry_order)

    return DayBookData(
      total_debit=sum(entry.debit for entry in entries),
      total_credit=sum(entry.credit for entry in entries),
      entries=entries,
    )


def _build_ledger_statement_data(
    db: Session,
    ledger: Ledger,
    from_date: date,
    to_date: date,
  company_id: int | None = None,
) -> LedgerStatementData:
    period_start = datetime.combine(from_date, time.min)
    period_end = datetime.combine(to_date, time.max)

    opening_totals = (
        _active_invoices_query(db, company_id=company_id)
        .with_entities(
            func.coalesce(func.sum(case((Invoice.voucher_type == "sales", Invoice.total_amount), else_=0)), 0),
            func.coalesce(func.sum(case((Invoice.voucher_type == "purchase", Invoice.total_amount), else_=0)), 0),
        )
        .filter(Invoice.ledger_id == ledger.id)
        .filter(Invoice.invoice_date < period_start)
        .one()
    )

    opening_payment_totals = (
        _active_payments_query(db, company_id=company_id)
        .with_entities(
            func.coalesce(func.sum(case((Payment.voucher_type == "payment", Payment.amount), else_=0)), 0),
            func.coalesce(func.sum(case((Payment.voucher_type == "receipt", Payment.amount), else_=0)), 0),
        func.coalesce(func.sum(case((((Payment.voucher_type == "opening_balance") & (Payment.amount > 0)), Payment.amount), else_=0)), 0),
        func.coalesce(func.sum(case((((Payment.voucher_type == "opening_balance") & (Payment.amount < 0)), -Payment.amount), else_=0)), 0),
        )
        .filter(Payment.ledger_id == ledger.id)
        .filter(Payment.date < period_start)
        .one()
    )

    opening_credit_note_summary = get_credit_note_ledger_summary(
        db,
        ledger_id=ledger.id,
      company_id=company_id,
        created_before=period_start,
    )

    opening_tds_debit = 0.0
    opening_tds_credit = 0.0
    for _, payment_tds, receipt_tds in _tds_totals_by_ledger(db, [ledger.id], company_id=company_id, before=period_start):
        opening_tds_debit += float(payment_tds)
        opening_tds_credit += float(receipt_tds)

    period_invoices = (
        _active_invoices_query(db, company_id=company_id)
        .filter(Invoice.ledger_id == ledger.id)
        .filter(Invoice.invoice_date >= period_start)
        .filter(Invoice.invoice_date <= period_end)
        .order_by(Invoice.invoice_date.asc(), Invoice.id.asc())
        .all()
    )

    period_payments = (
        _active_payments_query(db, company_id=company_id)
      .options(
        joinedload(Payment.account),
        joinedload(Payment.invoice_allocations).joinedload(PaymentInvoiceAllocation.invoice),
      )
        .filter(Payment.ledger_id == ledger.id)
        .filter(Payment.date >= period_start)
        .filter(Payment.date <= period_end)
        .order_by(Payment.date.asc(), Payment.id.asc())
        .all()
    )

    payment_allocation_invoices_by_id: dict[int, Invoice] = {}
    for payment in period_payments:
      for allocation in payment.invoice_allocations:
        if allocation.invoice is not None:
          payment_allocation_invoices_by_id[allocation.invoice.id] = allocation.invoice

    payment_invoice_summaries = build_invoice_payment_summaries(
      db,
      list(payment_allocation_invoices_by_id.values()),
    )

    period_credit_note_summary = get_credit_note_ledger_summary(
        db,
        ledger_id=ledger.id,
      company_id=company_id,
        created_from=period_start,
        created_to=period_end,
    )

    entries: list[LedgerStatementEntry] = []
    for invoice in period_invoices:
        entries.append(LedgerStatementEntry(
            entry_id=invoice.id,
            entry_type="invoice",
            date=invoice.invoice_date,
            voucher_type=invoice.voucher_type.title(),
            reference_number=invoice.invoice_number,
            particulars=invoice.ledger_name or ledger.name,
            debit=float(invoice.total_amount) if invoice.voucher_type == "sales" else 0.0,
            credit=float(invoice.total_amount) if invoice.voucher_type == "purchase" else 0.0,
        ))
    for payment in period_payments:
        debit, credit = _payment_debit_credit(payment)
        entry_allocations = []
        for allocation in payment.invoice_allocations:
          summary = payment_invoice_summaries.get(allocation.invoice_id)
          entry_allocations.append(
            LedgerStatementInvoiceAllocation(
              invoice_id=allocation.invoice_id,
              invoice_number=allocation.invoice.invoice_number if allocation.invoice else None,
              invoice_date=allocation.invoice.invoice_date if allocation.invoice else None,
              due_date=allocation.invoice.due_date if allocation.invoice else None,
              payment_status=summary.payment_status if summary else None,
              allocated_amount=float(allocation.allocated_amount or 0),
              tds_amount=float(allocation.tds_amount or 0),
              tds_section_ref=allocation.tds_section_ref,
            )
          )
        entries.append(LedgerStatementEntry(
            entry_id=payment.id,
            entry_type="payment",
            date=payment.date,
            voucher_type=_format_voucher_label(payment.voucher_type),
            reference_number=payment.payment_number,
            particulars=f"{_format_voucher_label(payment.voucher_type)}" + (f" ({payment.mode})" if payment.mode else ""),
            debit=debit,
            credit=credit,
            account_display_name=payment.account.display_name if payment.account else None,
            account_type=payment.account.account_type if payment.account else None,
            payment_reference=payment.reference,
            notes=payment.notes,
            invoice_allocations=entry_allocations,
        ))
        for allocation in payment.invoice_allocations:
            if float(allocation.tds_amount or 0) > 0:
                entries.append(_tds_statement_entry(payment, allocation))
    for credit_note_entry in period_credit_note_summary.entries:
        entries.append(LedgerStatementEntry(
            entry_id=credit_note_entry.entry_id,
            entry_type="credit_note",
            date=credit_note_entry.date,
            voucher_type=credit_note_entry.voucher_type,
            reference_number=credit_note_entry.credit_note_number,
            particulars=credit_note_entry.particulars,
            debit=credit_note_entry.debit,
            credit=credit_note_entry.credit,
        ))
    entries.sort(key=_entry_order)

    period_debit = sum(entry.debit for entry in entries)
    period_credit = sum(entry.credit for entry in entries)
    opening_debit = float(opening_totals[0]) + float(opening_payment_totals[0]) + float(opening_payment_totals[2]) + opening_credit_note_summary.purchase_credit_total + opening_tds_debit
    opening_credit = float(opening_totals[1]) + float(opening_payment_totals[1]) + float(opening_payment_totals[3]) + opening_credit_note_summary.sales_credit_total + opening_tds_credit
    opening_balance = opening_debit - opening_credit
    closing_balance = opening_balance + period_debit - period_credit

    # These are plain float sums, so a settled account (e.g. 0.10 + 0.20 - 0.30)
    # can leave a tiny residue such as -5.55e-17 instead of 0. Rounding to 2
    # places and adding 0.0 folds that residue away and turns any resulting
    # -0.0 into 0.0, so callers (the JSON API, the PDF and the share link,
    # which picks Dr/Cr by `closing >= 0`) always see a clean zero.
    period_debit = round(period_debit, 2) + 0.0
    period_credit = round(period_credit, 2) + 0.0
    opening_balance = round(opening_balance, 2) + 0.0
    closing_balance = round(closing_balance, 2) + 0.0

    return LedgerStatementData(
        opening_balance=opening_balance,
        period_debit=period_debit,
        period_credit=period_credit,
        closing_balance=closing_balance,
        entries=entries,
    )


def _build_tax_ledger_totals(entries: list[TaxLedgerEntry]) -> TaxLedgerTotals:
    debit_taxable = sum(entry.debit_taxable for entry in entries)
    credit_taxable = sum(entry.credit_taxable for entry in entries)

    debit_cgst = sum(entry.debit_cgst for entry in entries)
    debit_sgst = sum(entry.debit_sgst for entry in entries)
    debit_igst = sum(entry.debit_igst for entry in entries)
    debit_total_tax = sum(entry.debit_total_tax for entry in entries)

    credit_cgst = sum(entry.credit_cgst for entry in entries)
    credit_sgst = sum(entry.credit_sgst for entry in entries)
    credit_igst = sum(entry.credit_igst for entry in entries)
    credit_total_tax = sum(entry.credit_total_tax for entry in entries)

    return TaxLedgerTotals(
        debit_taxable=debit_taxable,
        credit_taxable=credit_taxable,
        net_taxable=debit_taxable - credit_taxable,
        debit_cgst=debit_cgst,
        debit_sgst=debit_sgst,
        debit_igst=debit_igst,
        debit_total_tax=debit_total_tax,
        credit_cgst=credit_cgst,
        credit_sgst=credit_sgst,
        credit_igst=credit_igst,
        credit_total_tax=credit_total_tax,
        net_cgst=debit_cgst - credit_cgst,
        net_sgst=debit_sgst - credit_sgst,
        net_igst=debit_igst - credit_igst,
        net_total_tax=debit_total_tax - credit_total_tax,
        debit_gross=debit_taxable + debit_total_tax,
        credit_gross=credit_taxable + credit_total_tax,
        net_gross=(debit_taxable + debit_total_tax) - (credit_taxable + credit_total_tax),
    )



def _build_tax_liability(entries: list[TaxLedgerEntry]) -> TaxLiability:
    """What actually has to be paid, after input credit is set off.

    Output tax is what sales collected and input credit what purchases paid,
    each net of its own credit notes. A head whose net runs backwards crosses
    over: an output reversal beyond the output itself becomes credit, and an
    input reversal beyond the input becomes liability.

    Set-off follows s.49(5), 49A, 49B and r.88A and is done by
    `compute_setoff`: IGST credit pays IGST first, then CGST or SGST in
    whichever order leaves least to pay, while CGST and SGST credit pay their
    own head and then IGST — never each other. Netting the three heads together instead, which is all
    `net_total_tax` does, understates the cash due whenever CGST credit sits
    against an SGST liability: unusable there, but it looks like it nets off.
    """
    heads = ("cgst", "sgst", "igst")
    output = dict.fromkeys(heads, 0.0)
    inp = dict.fromkeys(heads, 0.0)

    for entry in entries:
        # A credit note takes back what the invoice it is raised against put on
        # the same side, so it subtracts rather than moving to the other side.
        sign = -1.0 if entry.entry_type == "credit_note" else 1.0
        side = output if entry.source_voucher_type == "sales" else inp
        for head in heads:
            # Exactly one of the two carries the amount; which one is the
            # entry's Dr/Cr side, which is already what `side` picked out.
            side[head] += sign * (getattr(entry, f"debit_{head}") + getattr(entry, f"credit_{head}"))

    result = compute_setoff(output, inp)
    liability = {h: getattr(result, h).payable for h in heads}
    credit = {h: getattr(result, h).credit_carried_forward for h in heads}
    applied = {h: getattr(result, h).credit_used for h in heads}

    buckets = {
        head: TaxLiabilityBucket(
            output_tax=round(output[head], 2),
            input_credit=round(inp[head], 2),
            credit_used=round(applied[head], 2),
            payable=round(liability[head], 2),
            credit_carried_forward=round(credit[head], 2),
        )
        for head in heads
    }

    return TaxLiability(
        **buckets,
        output_tax=round(sum(output.values()), 2),
        input_credit=round(sum(inp.values()), 2),
        credit_used=round(sum(applied.values()), 2),
        payable=round(sum(liability.values()), 2),
        credit_carried_forward=round(sum(credit.values()), 2),
    )


@router.post("", response_model=LedgerOut, include_in_schema=False)
@router.post("/", response_model=LedgerOut)
def create_ledger(
    payload: LedgerCreate,
    db: Session = Depends(get_tenant_db),
  current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
  active_company: CompanyProfile = Depends(get_active_company),
):
  company_id = getattr(active_company, "id", None)
  gst = payload.gst
  if gst:
    # A deleted ledger's GSTIN is free again (#1050).
    existing_query = db.query(Ledger).filter(Ledger.gst == gst, Ledger.deleted_at.is_(None))
    if company_id is not None:
      existing_query = existing_query.filter(company_scope(Ledger.company_id, company_id))
    existing_ledger = existing_query.first()
    if existing_ledger:
      raise HTTPException(status_code=400, detail="Ledger with this GST already exists")

  ledger = Ledger(
    name=payload.name.strip(),
    contact_person=payload.contact_person.strip() if payload.contact_person else None,
    address=payload.address.strip(),
    gst=gst,
    pan=payload.pan,
    party_type=payload.party_type,
    account_type=payload.account_type,
    customer_segment=payload.customer_segment.strip() if payload.customer_segment else None,
    tcs_declaration_received=bool(payload.tcs_declaration_received),
    phone_number=payload.phone_number.strip(),
    email=payload.email.strip() if payload.email else None,
    website=payload.website.strip() if payload.website else None,
    bank_name=payload.bank_name.strip() if payload.bank_name else None,
    branch_name=payload.branch_name.strip() if payload.branch_name else None,
    account_name=payload.account_name.strip() if payload.account_name else None,
    account_number=payload.account_number.strip() if payload.account_number else None,
    ifsc_code=payload.ifsc_code.strip().upper() if payload.ifsc_code else None,
    company_id=company_id,
  )
  db.add(ledger)
  try:
    db.flush()
    _sync_opening_balance(db, ledger.id, payload.opening_balance, current_user.id, company_id=company_id)
    db.commit()
  except IntegrityError as exc:
    db.rollback()
    if "ix_buyers_gst" in str(exc.orig) or "buyers_gst_key" in str(exc.orig):
      raise HTTPException(
        status_code=400,
        detail="Buyer with this GST already exists. Run latest migrations to enable per-company GST uniqueness.",
      )
    raise
  db.refresh(ledger)

  track(
    "ledger_created",
    distinct_id_for(current_user),
    {
      "ledger_id": ledger.id,
      "has_gst": bool(ledger.gst),
      "has_opening_balance": float(payload.opening_balance or 0) != 0,
      "has_bank_details": bool(ledger.account_number),
    },
  )
  return _serialize_ledger(db, ledger, company_id=company_id)


# Sort values accepted by list_ledgers. `balance_desc` is not a column, so it
# is applied in Python from _ledger_balances (see below) rather than in SQL.
_LEDGER_SORT_ORDERS = {
    "name": (Ledger.name.asc(), Ledger.id.asc()),
    "-name": (Ledger.name.desc(), Ledger.id.asc()),
    "newest": (Ledger.created_at.desc(), Ledger.id.desc()),
}


@router.get("", response_model=PaginatedLedgerOut, include_in_schema=False)
@router.get("/", response_model=PaginatedLedgerOut)
def list_ledgers(
    page: int = Query(1, ge=1, le=MAX_PAGE),
    page_size: int = Query(20, ge=1, le=500),
    search: str = Query(""),
    account_type: str | None = Query(None, pattern="^(customer|supplier|both)$"),
    customer_segment: str | None = Query(None),
    sort: str = Query("name", pattern="^(name|-name|newest|balance_desc)$"),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    # Every ledger picker and search reads this list, so a deleted ledger (#1050)
    # drops out of all of them here.
    query = db.query(Ledger).filter(Ledger.deleted_at.is_(None))
    if account_type == "customer":
        query = query.filter(Ledger.account_type.in_(("customer", "both")))
    elif account_type == "supplier":
        query = query.filter(Ledger.account_type.in_(("supplier", "both")))
    elif account_type == "both":
        query = query.filter(Ledger.account_type == "both")
    if customer_segment and customer_segment.strip():
        query = query.filter(Ledger.customer_segment == customer_segment.strip())
    if company_id is not None:
      query = query.filter(company_scope(Ledger.company_id, company_id))
    if search.strip():
        pattern = contains_pattern(search)
        query = query.filter(
            or_(
                Ledger.name.ilike(pattern, escape="\\"),
                Ledger.gst.ilike(pattern, escape="\\"),
                Ledger.phone_number.ilike(pattern, escape="\\"),
                Ledger.email.ilike(pattern, escape="\\"),
            )
        )
    total = query.count()
    if sort == "balance_desc":
        # Balances come from grouped aggregates, not a column, so ordering in
        # SQL would need a balance subquery. Sort the matching ids by their
        # computed balance instead, then page the ordered ids: sorting only
        # the fetched page would give the wrong order across pages.
        id_name_rows = query.with_entities(Ledger.id, Ledger.name).all()
        all_balances = _ledger_balances(db, [row[0] for row in id_name_rows], company_id=company_id)
        ordered_ids = [
            row[0]
            for row in sorted(
                id_name_rows,
                key=lambda row: (-all_balances.get(row[0], 0.0), row[1]),
            )
        ]
        page_ids = ordered_ids[(page - 1) * page_size: page * page_size]
        items_by_id = {
            ledger.id: ledger
            for ledger in db.query(Ledger).filter(Ledger.id.in_(page_ids)).all()
        }
        items = [items_by_id[ledger_id] for ledger_id in page_ids if ledger_id in items_by_id]
        balances = all_balances
    else:
        items = (
            query.order_by(*_LEDGER_SORT_ORDERS[sort])
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )
        balances = _ledger_balances(db, [ledger.id for ledger in items], company_id=company_id)
    ledgers_out = [
        LedgerOut.model_validate(ledger).model_copy(update={"balance": balances.get(ledger.id, 0.0)})
        for ledger in items
    ]
    return PaginatedLedgerOut(
        items=ledgers_out,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size if total > 0 else 1,
    )


@router.get("/day-book", response_model=DayBookOut)
def get_day_book(
    from_date: date | None = Query(None),
    to_date: date | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    fy_label: str | None = None
    financial_year_id: int | None = None
    if from_date is None or to_date is None:
        active_fy = get_active_fy(db, company_id=company_id)
        if active_fy is None:
            raise HTTPException(
                status_code=400,
                detail="No active financial year found. Please provide from_date and to_date, or activate a financial year.",
            )
        from_date = active_fy.start_date
        to_date = active_fy.end_date
        fy_label = active_fy.label
        financial_year_id = active_fy.id

    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    day_book_data = _build_day_book_data(
      db,
      from_date=from_date,
      to_date=to_date,
      company_id=company_id,
    )

    return DayBookOut(
        from_date=from_date,
        to_date=to_date,
      total_debit=day_book_data.total_debit,
      total_credit=day_book_data.total_credit,
      entries=day_book_data.entries,
        fy_label=fy_label,
        financial_year_id=financial_year_id,
    )


@router.get("/day-book/pdf")
def download_day_book_pdf(
    from_date: date = Query(...),
    to_date: date = Query(...),
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
  ):
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
      raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    company = active_company if company_id is not None else legacy_default_company(db)
    currency = company.currency_code if company and company.currency_code else "INR"
    resolved_paper = resolve_paper(paper, company, report=True)

    day_book_data = _build_day_book_data(
      db,
      from_date=from_date,
      to_date=to_date,
      company_id=company_id,
    )

    html = _build_day_book_html(
      company=company,
      from_date=from_date,
      to_date=to_date,
      entries=day_book_data.entries,
      total_debit=day_book_data.total_debit,
      total_credit=day_book_data.total_credit,
      currency=currency,
      paper=resolved_paper,
    )

    pdf_bytes = render_pdf(html, resolved_paper)
    buf = BytesIO(pdf_bytes)
    filename = f"day_book_{from_date}_{to_date}.pdf"

    return StreamingResponse(
      buf,
      media_type="application/pdf",
      headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/day-book/csv")
def download_day_book_csv(
    from_date: date = Query(...),
    to_date: date = Query(...),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
  ):
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
      raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    day_book_data = _build_day_book_data(
      db,
      from_date=from_date,
      to_date=to_date,
      company_id=company_id,
    )

    csv_buffer = StringIO(newline="")
    writer = csv.writer(csv_buffer)
    writer.writerow(["Date", "Voucher Type", "Reference", "Ledger", "Particulars", "Debit", "Credit"])

    for entry in day_book_data.entries:
      writer.writerow([
        entry.date.date().isoformat(),
        entry.voucher_type,
        entry.reference_number or "",
        entry.ledger_name,
        entry.particulars,
        f"{entry.debit:.2f}" if entry.debit > 0 else "",
        f"{entry.credit:.2f}" if entry.credit > 0 else "",
      ])

    writer.writerow([])
    writer.writerow(["", "", "", "", "Totals", f"{day_book_data.total_debit:.2f}", f"{day_book_data.total_credit:.2f}"])

    csv_bytes = csv_buffer.getvalue().encode("utf-8-sig")
    filename = f"day_book_{from_date}_{to_date}.csv"

    return StreamingResponse(
      BytesIO(csv_bytes),
      media_type="text/csv; charset=utf-8",
      headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/tax-ledger", response_model=TaxLedgerOut, include_in_schema=False)
@router.get("/tax-ledger/", response_model=TaxLedgerOut)
def get_tax_ledger(
    from_date: date | None = Query(None),
    to_date: date | None = Query(None),
    voucher_type: str | None = Query(None, pattern="^(sales|purchase)$"),
    gst_rate: float | None = Query(None, ge=0, allow_inf_nan=False),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    fy_label: str | None = None
    financial_year_id: int | None = None
    if from_date is None or to_date is None:
        active_fy = get_active_fy(db, company_id=company_id)
        if active_fy is None:
            raise HTTPException(
                status_code=400,
                detail="No active financial year found. Please provide from_date and to_date, or activate a financial year.",
            )
        from_date = active_fy.start_date
        to_date = active_fy.end_date
        fy_label = active_fy.label
        financial_year_id = active_fy.id

    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    period_start = datetime.combine(from_date, time.min)
    period_end = datetime.combine(to_date, time.max)

    invoice_query = (
        db.query(
            Invoice.id.label("entry_id"),
            Invoice.invoice_date.label("entry_date"),
            Invoice.voucher_type.label("source_voucher_type"),
            Invoice.invoice_number.label("reference_number"),
            Invoice.ledger_name.label("ledger_name"),
            Invoice.ledger_gst.label("ledger_gst"),
            InvoiceItem.gst_rate.label("gst_rate"),
            func.coalesce(func.sum(InvoiceItem.taxable_amount), 0).label("taxable_amount"),
            func.coalesce(func.sum(InvoiceItem.cgst_amount), 0).label("cgst_amount"),
            func.coalesce(func.sum(InvoiceItem.sgst_amount), 0).label("sgst_amount"),
            func.coalesce(func.sum(InvoiceItem.igst_amount), 0).label("igst_amount"),
        )
        .join(InvoiceItem, InvoiceItem.invoice_id == Invoice.id)
        .filter(Invoice.status == "active")
        .filter(Invoice.invoice_date >= period_start)
        .filter(Invoice.invoice_date <= period_end)
    )
    if company_id is not None:
        invoice_query = invoice_query.filter(company_scope(Invoice.company_id, company_id))

    if voucher_type is not None:
        invoice_query = invoice_query.filter(Invoice.voucher_type == voucher_type)
    if gst_rate is not None:
        invoice_query = invoice_query.filter(InvoiceItem.gst_rate == gst_rate)

    invoice_rows = (
        invoice_query
        .group_by(
            Invoice.id,
            Invoice.invoice_date,
            Invoice.voucher_type,
            Invoice.invoice_number,
            Invoice.ledger_name,
            Invoice.ledger_gst,
            InvoiceItem.gst_rate,
        )
        .order_by(Invoice.invoice_date.asc(), Invoice.id.asc(), InvoiceItem.gst_rate.asc())
        .all()
    )

    credit_note_query = (
        db.query(
            CreditNote.id.label("entry_id"),
            CreditNote.credit_note_date.label("entry_date"),
            Invoice.voucher_type.label("source_voucher_type"),
            CreditNote.credit_note_number.label("reference_number"),
            Invoice.ledger_name.label("ledger_name"),
            Invoice.ledger_gst.label("ledger_gst"),
            CreditNoteItem.gst_rate.label("gst_rate"),
            func.coalesce(func.sum(CreditNoteItem.taxable_amount), 0).label("taxable_amount"),
        func.coalesce(
          func.sum(
            case(
              (func.coalesce(InvoiceItem.igst_amount, 0) > 0, 0),
              else_=CreditNoteItem.tax_amount / 2,
            )
          ),
          0,
        ).label("cgst_amount"),
        func.coalesce(
          func.sum(
            case(
              (func.coalesce(InvoiceItem.igst_amount, 0) > 0, 0),
              else_=CreditNoteItem.tax_amount / 2,
            )
          ),
          0,
        ).label("sgst_amount"),
        func.coalesce(
          func.sum(
            case(
              (func.coalesce(InvoiceItem.igst_amount, 0) > 0, CreditNoteItem.tax_amount),
              else_=0,
            )
          ),
          0,
        ).label("igst_amount"),
        )
        .join(CreditNoteItem, CreditNoteItem.credit_note_id == CreditNote.id)
        .join(Invoice, Invoice.id == CreditNoteItem.invoice_id)
      .outerjoin(InvoiceItem, InvoiceItem.id == CreditNoteItem.invoice_item_id)
        .filter(CreditNote.status == "active")
        .filter(CreditNote.credit_note_date >= period_start)
        .filter(CreditNote.credit_note_date <= period_end)
    )
    if company_id is not None:
      credit_note_query = credit_note_query.filter(company_scope(CreditNote.company_id, company_id))

    if voucher_type is not None:
        credit_note_query = credit_note_query.filter(Invoice.voucher_type == voucher_type)
    if gst_rate is not None:
        credit_note_query = credit_note_query.filter(CreditNoteItem.gst_rate == gst_rate)

    credit_note_rows = (
        credit_note_query
        .group_by(
            CreditNote.id,
            CreditNote.credit_note_date,
            Invoice.voucher_type,
            CreditNote.credit_note_number,
            Invoice.ledger_name,
            Invoice.ledger_gst,
            CreditNoteItem.gst_rate,
        )
        .order_by(CreditNote.credit_note_date.asc(), CreditNote.id.asc(), CreditNoteItem.gst_rate.asc())
        .all()
    )

    entries: list[TaxLedgerEntry] = []
    for row in invoice_rows:
        cgst_amount = float(row.cgst_amount or 0)
        sgst_amount = float(row.sgst_amount or 0)
        igst_amount = float(row.igst_amount or 0)
        total_tax = cgst_amount + sgst_amount + igst_amount

        is_sales = row.source_voucher_type == "sales"
        entries.append(TaxLedgerEntry(
            entry_id=row.entry_id,
            entry_type="invoice",
            date=row.entry_date,
            voucher_type=row.source_voucher_type.title(),
            source_voucher_type=row.source_voucher_type,
            reference_number=row.reference_number or f"INV-{row.entry_id}",
            ledger_name=row.ledger_name or "Unknown ledger",
            ledger_gst=row.ledger_gst,
            particulars=f"{row.source_voucher_type.title()} Invoice",
            gst_rate=float(row.gst_rate or 0),
            taxable_amount=float(row.taxable_amount or 0),
            debit_taxable=float(row.taxable_amount or 0) if is_sales else 0.0,
            credit_taxable=0.0 if is_sales else float(row.taxable_amount or 0),
            debit_cgst=cgst_amount if is_sales else 0.0,
            debit_sgst=sgst_amount if is_sales else 0.0,
            debit_igst=igst_amount if is_sales else 0.0,
            debit_total_tax=total_tax if is_sales else 0.0,
            credit_cgst=0.0 if is_sales else cgst_amount,
            credit_sgst=0.0 if is_sales else sgst_amount,
            credit_igst=0.0 if is_sales else igst_amount,
            credit_total_tax=0.0 if is_sales else total_tax,
        ))

    for row in credit_note_rows:
        cgst_amount = float(row.cgst_amount or 0)
        sgst_amount = float(row.sgst_amount or 0)
        igst_amount = float(row.igst_amount or 0)
        total_tax = cgst_amount + sgst_amount + igst_amount

        source_is_sales = row.source_voucher_type == "sales"
        entries.append(TaxLedgerEntry(
            entry_id=row.entry_id,
            entry_type="credit_note",
            date=row.entry_date,
            voucher_type="Credit Note",
            source_voucher_type=row.source_voucher_type,
            reference_number=row.reference_number or f"CN-{row.entry_id}",
            ledger_name=row.ledger_name or "Unknown ledger",
            ledger_gst=row.ledger_gst,
            particulars=f"Credit Note against {row.source_voucher_type.title()} Invoice",
            gst_rate=float(row.gst_rate or 0),
            taxable_amount=float(row.taxable_amount or 0),
            debit_taxable=0.0 if source_is_sales else float(row.taxable_amount or 0),
            credit_taxable=float(row.taxable_amount or 0) if source_is_sales else 0.0,
            debit_cgst=0.0 if source_is_sales else cgst_amount,
            debit_sgst=0.0 if source_is_sales else sgst_amount,
            debit_igst=0.0 if source_is_sales else igst_amount,
            debit_total_tax=0.0 if source_is_sales else total_tax,
            credit_cgst=cgst_amount if source_is_sales else 0.0,
            credit_sgst=sgst_amount if source_is_sales else 0.0,
            credit_igst=igst_amount if source_is_sales else 0.0,
            credit_total_tax=total_tax if source_is_sales else 0.0,
        ))

    entries.sort(key=lambda entry: (*_entry_order(entry), entry.entry_id, entry.gst_rate))

    return TaxLedgerOut(
        from_date=from_date,
        to_date=to_date,
        voucher_type=voucher_type,
        gst_rate=gst_rate,
        entries=entries,
        totals=_build_tax_ledger_totals(entries),
        liability=_build_tax_liability(entries),
        fy_label=fy_label,
        financial_year_id=financial_year_id,
    )


_PAN_ENTITY_TO_PARTY_TYPE = {
    "P": "individual",
    "C": "company",
    "H": "huf",
    "F": "firm",
}


@router.get("/gstin-lookup/{gstin}", response_model=GstinLookupOut)
def lookup_gstin(
    gstin: str,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Decode PAN, state, party type, and optionally fetch legal/trade name & address from GSTIN."""
    import httpx
    from src.core.config import settings
    from src.core.validation import normalize_gstin, pan_from_gstin
    from src.services.eway_bill_service import STATE_CODES

    try:
        normalized = normalize_gstin(gstin)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not normalized:
        raise HTTPException(status_code=400, detail="Enter a 15-character GSTIN")

    pan = pan_from_gstin(normalized)
    state_code = normalized[:2]
    state_name = STATE_CODES.get(state_code)
    party_type = _PAN_ENTITY_TO_PARTY_TYPE.get(pan[3], "other") if pan and len(pan) >= 4 else None

    # 1. Check if this company already has a ledger with this GSTIN
    company_id = getattr(active_company, "id", None)
    existing_query = db.query(Ledger).filter(Ledger.gst == normalized, Ledger.deleted_at.is_(None))
    if company_id is not None:
        existing_query = existing_query.filter(company_scope(Ledger.company_id, company_id))
    existing = existing_query.first()
    if existing is not None:
        return GstinLookupOut(
            gstin=normalized,
            valid=True,
            pan=pan,
            state_code=state_code,
            state_name=state_name,
            party_type=existing.party_type or party_type,
            legal_name=existing.name,
            trade_name=existing.name,
            address=existing.address or None,
            source="company_ledger",
        )

    # 2. If GSTINCHECK_API_KEY is configured, fetch live legal name & registered address;
    # otherwise try public GSTIN lookup endpoints with a short timeout.
    def _parse_gst_data(data: dict) -> tuple[str | None, str | None, str | None]:
        pradr = data.get("pradr") or {}
        addr_obj = pradr.get("addr") if isinstance(pradr, dict) else {}
        addr_parts = [
            addr_obj.get("bno"),
            addr_obj.get("flno"),
            addr_obj.get("bnm"),
            addr_obj.get("st"),
            addr_obj.get("loc"),
            addr_obj.get("dst"),
            addr_obj.get("stcd"),
            addr_obj.get("pncd"),
        ] if isinstance(addr_obj, dict) else []
        formatted_addr = ", ".join(str(p).strip() for p in addr_parts if p and str(p).strip())
        if not formatted_addr and isinstance(pradr, dict) and isinstance(pradr.get("adr"), str):
            formatted_addr = pradr["adr"].strip()
        if not formatted_addr and isinstance(data.get("address"), str):
            formatted_addr = data["address"].strip()
        t_name = (data.get("tradeNam") or data.get("trade_name") or "").strip() or None
        l_name = (data.get("lgnm") or data.get("legal_name") or "").strip() or None
        return l_name, t_name or l_name, formatted_addr or None

    company_key = (getattr(active_company, "gstincheck_api_key", None) or "").strip() if active_company else ""
    api_key = company_key or (getattr(settings, "GSTINCHECK_API_KEY", None) or "").strip()
    if api_key:
        try:
            resp = httpx.get(
                f"https://sheet.gstincheck.co.in/check/{api_key}/{normalized}",
                timeout=6.0,
            )
            if resp.status_code == 200:
                payload = resp.json()
                data = payload.get("data") or {}
                if payload.get("flag") and isinstance(data, dict):
                    legal_name, trade_name, formatted_addr = _parse_gst_data(data)
                    if trade_name or legal_name or formatted_addr:
                        return GstinLookupOut(
                            gstin=normalized,
                            valid=True,
                            pan=pan,
                            state_code=state_code,
                            state_name=state_name,
                            party_type=party_type,
                            legal_name=legal_name,
                            trade_name=trade_name,
                            address=formatted_addr,
                            source="gst_portal",
                        )
        except Exception:
            pass

    for public_url in (
        f"https://appyflow.in/api/verifyGST?gstNo={normalized}",
        f"https://gstapi.charteredinfo.com/commonapi/v1.1/search?action=TP&gstin={normalized}",
    ):
        try:
            resp = httpx.get(public_url, timeout=4.0)
            if resp.status_code != 200:
                continue
            payload = resp.json()
            data = payload.get("taxpayerInfo") or payload.get("data") or payload
            if not isinstance(data, dict):
                continue
            legal_name, trade_name, formatted_addr = _parse_gst_data(data)
            if trade_name or legal_name or formatted_addr:
                return GstinLookupOut(
                    gstin=normalized,
                    valid=True,
                    pan=pan,
                    state_code=state_code,
                    state_name=state_name,
                    party_type=party_type,
                    legal_name=legal_name,
                    trade_name=trade_name,
                    address=formatted_addr,
                    source="gst_portal",
                )
        except Exception:
            continue

    return GstinLookupOut(
        gstin=normalized,
        valid=True,
        pan=pan,
        state_code=state_code,
        state_name=state_name,
        party_type=party_type,
        source="checksum",
    )


@router.get("/tally-xml")
def export_tally_prime_xml(
    from_date: date | None = Query(None),
    to_date: date | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Export Sales, Purchase, Receipt, Payment, Contra, and Journal vouchers in Tally Prime XML format."""
    from html import escape as _xml_escape
    from src.models.company_account import CompanyAccount
    from src.models.journal_entry import JournalEntry

    query = db.query(Invoice).filter(
        Invoice.company_id == active_company.id,
        Invoice.status == "active",
        Invoice.voucher_type.in_(("sales", "purchase")),
    )
    if from_date:
        query = query.filter(Invoice.invoice_date >= from_date)
    if to_date:
        query = query.filter(Invoice.invoice_date <= to_date)
    invoices = query.order_by(Invoice.invoice_date.asc(), Invoice.id.asc()).limit(2000).all()

    voucher_blocks: list[str] = []
    for inv in invoices:
        dt_str = inv.invoice_date.strftime("%Y%m%d") if inv.invoice_date else ""
        v_num = _xml_escape(inv.invoice_number or f"INV-{inv.id}")
        party = _xml_escape(inv.ledger_name or "Cash")
        total = float(inv.total_amount or 0)
        is_purchase = inv.voucher_type == "purchase"
        vch_type = "Purchase" if is_purchase else "Sales"
        ledger_head = "Purchase" if is_purchase else "Sales"
        party_pos = "No" if is_purchase else "Yes"
        party_amt = f"{total:.2f}" if is_purchase else f"-{total:.2f}"
        head_pos = "Yes" if is_purchase else "No"
        head_amt = f"-{total:.2f}" if is_purchase else f"{total:.2f}"
        voucher_blocks.append(
            f"""<TALLYMESSAGE xmlns:UDF="TallyUDF">
  <VOUCHER VCHTYPE="{vch_type}" ACTION="Create">
    <DATE>{dt_str}</DATE>
    <VOUCHERTYPENAME>{vch_type}</VOUCHERTYPENAME>
    <VOUCHERNUMBER>{v_num}</VOUCHERNUMBER>
    <PARTYLEDGERNAME>{party}</PARTYLEDGERNAME>
    <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>{party}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>{party_pos}</ISDEEMEDPOSITIVE>
      <AMOUNT>{party_amt}</AMOUNT>
    </ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>{ledger_head}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>{head_pos}</ISDEEMEDPOSITIVE>
      <AMOUNT>{head_amt}</AMOUNT>
    </ALLLEDGERENTRIES.LIST>
  </VOUCHER>
</TALLYMESSAGE>"""
        )

    acct_names = {
        a.id: a.display_name
        for a in db.query(CompanyAccount).filter(CompanyAccount.company_id == active_company.id).all()
    }
    pay_q = db.query(Payment).filter(
        Payment.company_id == active_company.id,
        Payment.status == "active",
        Payment.voucher_type.in_(("receipt", "payment")),
    )
    if from_date:
        pay_q = pay_q.filter(func.date(Payment.date) >= from_date)
    if to_date:
        pay_q = pay_q.filter(func.date(Payment.date) <= to_date)
    for p in pay_q.order_by(Payment.date.asc(), Payment.id.asc()).limit(2000).all():
        dt_str = p.date.strftime("%Y%m%d") if p.date else ""
        v_num = _xml_escape(p.payment_number or f"PAY-{p.id}")
        party = _xml_escape((p.ledger.name if getattr(p, "ledger", None) else None) or f"Ledger #{p.ledger_id}")
        bank_head = _xml_escape(acct_names.get(p.account_id) or p.mode or "Cash")
        amt = float(p.amount or 0)
        is_rec = p.voucher_type == "receipt"
        vch_type = "Receipt" if is_rec else "Payment"
        bank_pos = "Yes" if is_rec else "No"
        bank_amt = f"-{amt:.2f}" if is_rec else f"{amt:.2f}"
        party_pos = "No" if is_rec else "Yes"
        party_amt = f"{amt:.2f}" if is_rec else f"-{amt:.2f}"
        voucher_blocks.append(
            f"""<TALLYMESSAGE xmlns:UDF="TallyUDF">
  <VOUCHER VCHTYPE="{vch_type}" ACTION="Create">
    <DATE>{dt_str}</DATE>
    <VOUCHERTYPENAME>{vch_type}</VOUCHERTYPENAME>
    <VOUCHERNUMBER>{v_num}</VOUCHERNUMBER>
    <PARTYLEDGERNAME>{party}</PARTYLEDGERNAME>
    <NARRATION>{_xml_escape(p.notes or p.reference or "")}</NARRATION>
    <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>{bank_head}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>{bank_pos}</ISDEEMEDPOSITIVE>
      <AMOUNT>{bank_amt}</AMOUNT>
    </ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>{party}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>{party_pos}</ISDEEMEDPOSITIVE>
      <AMOUNT>{party_amt}</AMOUNT>
    </ALLLEDGERENTRIES.LIST>
  </VOUCHER>
</TALLYMESSAGE>"""
        )

    je_q = db.query(JournalEntry).filter(JournalEntry.company_id == active_company.id).order_by(JournalEntry.entry_date.asc(), JournalEntry.id.asc()).limit(2000).all()
    for je in je_q:
        raw_dt = str(je.entry_date or "")[:10]
        if from_date and raw_dt and raw_dt < from_date.isoformat():
            continue
        if to_date and raw_dt and raw_dt > to_date.isoformat():
            continue
        dt_str = raw_dt.replace("-", "")
        vch_type = "Contra" if je.entry_type == "contra" else "Journal"
        dr = _xml_escape(je.debit_account or "Cash")
        cr = _xml_escape(je.credit_account or "Capital")
        amt = float(je.amount or 0)
        voucher_blocks.append(
            f"""<TALLYMESSAGE xmlns:UDF="TallyUDF">
  <VOUCHER VCHTYPE="{vch_type}" ACTION="Create">
    <DATE>{dt_str}</DATE>
    <VOUCHERTYPENAME>{vch_type}</VOUCHERTYPENAME>
    <VOUCHERNUMBER>{_xml_escape(je.voucher_number or f"JRN-{je.id}")}</VOUCHERNUMBER>
    <NARRATION>{_xml_escape(je.narration or "")}</NARRATION>
    <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>{dr}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
      <AMOUNT>-{amt:.2f}</AMOUNT>
    </ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>{cr}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
      <AMOUNT>{amt:.2f}</AMOUNT>
    </ALLLEDGERENTRIES.LIST>
  </VOUCHER>
</TALLYMESSAGE>"""
        )

    xml_doc = f"""<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC>
      <REQUESTDATA>
        {"".join(voucher_blocks)}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>"""
    return StreamingResponse(
        BytesIO(xml_doc.encode("utf-8")),
        media_type="application/xml; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="tally_vouchers.xml"'},
    )


@router.get("/accounting-books")
def get_accounting_books(
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    financial_year_id: int | None = Query(default=None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Compute Tally-style Trial Balance, Trading & P&L, Balance Sheet, and Cash/Bank summary from real DB records."""
    from collections import defaultdict
    from src.models.buyer import Buyer
    from src.models.company_account import CompanyAccount
    from src.models.expense import Expense
    from src.models.financial_year import FinancialYear
    from src.models.inventory import Inventory
    from src.models.journal_entry import JournalEntry
    from src.models.product import Product

    cid = active_company.id
    if financial_year_id and (from_date is None or to_date is None):
        fy = db.query(FinancialYear).filter(FinancialYear.id == financial_year_id, FinancialYear.company_id == cid).first()
        if fy:
            from_date = from_date or fy.start_date
            to_date = to_date or fy.end_date

    inv_q = db.query(Invoice).filter(Invoice.company_id == cid, Invoice.status == "active")
    if from_date:
        inv_q = inv_q.filter(func.date(Invoice.invoice_date) >= from_date)
    if to_date:
        inv_q = inv_q.filter(func.date(Invoice.invoice_date) <= to_date)
    invoices = inv_q.all()

    cn_q = db.query(CreditNote).filter(CreditNote.company_id == cid, CreditNote.status == "active")
    if from_date:
        cn_q = cn_q.filter(CreditNote.credit_note_date >= from_date)
    if to_date:
        cn_q = cn_q.filter(CreditNote.credit_note_date <= to_date)
    credit_notes = cn_q.all()

    pay_q = db.query(Payment).filter(Payment.company_id == cid, Payment.status == "active")
    if from_date:
        pay_q = pay_q.filter(func.date(Payment.date) >= from_date)
    if to_date:
        pay_q = pay_q.filter(func.date(Payment.date) <= to_date)
    payments = pay_q.all()

    exp_q = db.query(Expense).filter(Expense.company_id == cid)
    if from_date:
        exp_q = exp_q.filter(Expense.expense_date >= from_date)
    if to_date:
        exp_q = exp_q.filter(Expense.expense_date <= to_date)
    expenses = exp_q.all()

    jrn_q = db.query(JournalEntry).filter(JournalEntry.company_id == cid)
    if from_date:
        jrn_q = jrn_q.filter(JournalEntry.entry_date >= from_date.isoformat())
    if to_date:
        jrn_q = jrn_q.filter(JournalEntry.entry_date <= to_date.isoformat())
    journals = jrn_q.all()

    accounts = db.query(CompanyAccount).filter(CompanyAccount.company_id == cid, CompanyAccount.is_active.is_(True)).order_by(CompanyAccount.id.asc()).all()
    buyers = db.query(Buyer).filter(Buyer.company_id == cid, Buyer.deleted_at.is_(None)).order_by(Buyer.name.asc()).all()
    products = db.query(Product).filter(Product.company_id == cid, Product.is_active.is_(True)).all()

    # 1. Sales, Purchases & GST
    sales_taxable = 0.0
    sales_gst = 0.0
    sales_gross = 0.0
    purchase_taxable = 0.0
    purchase_gst = 0.0
    purchase_gross = 0.0
    party_delta: dict[int, float] = defaultdict(float)  # + = receivable (Dr), - = payable (Cr)
    party_dr: dict[int, float] = defaultdict(float)
    party_cr: dict[int, float] = defaultdict(float)

    for inv in invoices:
        taxable = float(inv.taxable_amount or 0)
        gst = float(inv.total_tax_amount or 0)
        total = float(inv.total_amount or 0)
        if inv.voucher_type == "purchase":
            purchase_taxable += taxable
            purchase_gst += gst
            purchase_gross += total
            if inv.ledger_id:
                party_delta[inv.ledger_id] -= total
                party_cr[inv.ledger_id] += total
        else:
            sales_taxable += taxable
            sales_gst += gst
            sales_gross += total
            if inv.ledger_id:
                party_delta[inv.ledger_id] += total
                party_dr[inv.ledger_id] += total

    for cn in credit_notes:
        taxable = float(cn.taxable_amount or 0)
        gst = float(cn.total_tax_amount or 0)
        total = float(cn.total_amount or 0)
        if getattr(cn, "note_type", "credit") == "debit":
            purchase_taxable -= taxable
            purchase_gst -= gst
            purchase_gross -= total
            if cn.ledger_id:
                party_delta[cn.ledger_id] += total
                party_dr[cn.ledger_id] += total
        else:
            sales_taxable -= taxable
            sales_gst -= gst
            sales_gross -= total
            if cn.ledger_id:
                party_delta[cn.ledger_id] -= total
                party_cr[cn.ledger_id] += total

    # 2. Cash & Bank Accounts + Payments/Receipts
    acct_receipts: dict[int, float] = defaultdict(float)
    acct_payments: dict[int, float] = defaultdict(float)
    acct_contra_in: dict[int, float] = defaultdict(float)
    acct_contra_out: dict[int, float] = defaultdict(float)
    acct_by_name = {a.display_name.strip().lower(): a for a in accounts if a.display_name}
    tds_collected = 0.0
    tds_deducted = 0.0

    default_acct_id = accounts[0].id if accounts else None
    for pay in payments:
        amt = float(pay.amount or 0)
        tds = float(getattr(pay, "tds_amount", 0) or 0)
        aid = pay.account_id or default_acct_id
        if pay.voucher_type == "payment":
            if aid:
                acct_payments[aid] += amt
            tds_deducted += tds
            if pay.ledger_id:
                party_delta[pay.ledger_id] += amt + tds
                party_dr[pay.ledger_id] += amt + tds
        else:
            if aid:
                acct_receipts[aid] += amt
            tds_collected += tds
            if pay.ledger_id:
                party_delta[pay.ledger_id] -= amt + tds
                party_cr[pay.ledger_id] += amt + tds

    # 3. Expenses by category
    expense_by_cat: dict[str, float] = defaultdict(float)
    total_expenses = 0.0
    for ex in expenses:
        amt = float(ex.amount or 0)
        total_expenses += amt
        expense_by_cat[ex.category or "Other"] += amt
        # Deduct cash/bank expenses from matching account or default cash account
        mode = (ex.payment_mode or "").lower()
        matched_aid = default_acct_id
        for a in accounts:
            if a.account_type == "cash" and "cash" in mode:
                matched_aid = a.id
                break
            if a.account_type == "bank" and "cash" not in mode:
                matched_aid = a.id
                break
        if matched_aid:
            acct_payments[matched_aid] += amt

    # 4. Journal & Contra entries
    journal_net: dict[str, float] = defaultdict(float)  # + = Dr, - = Cr
    for j in journals:
        amt = float(j.amount or 0)
        dr_name = (j.debit_account or "").strip()
        cr_name = (j.credit_account or "").strip()
        dr_acct = acct_by_name.get(dr_name.lower())
        cr_acct = acct_by_name.get(cr_name.lower())
        if dr_acct:
            acct_contra_in[dr_acct.id] += amt
        elif dr_name:
            journal_net[dr_name] += amt
        if cr_acct:
            acct_contra_out[cr_acct.id] += amt
        elif cr_name:
            journal_net[cr_name] -= amt

    cash_bank_accounts = []
    total_cash_bank = 0.0
    for a in accounts:
        opening = float(a.opening_balance or 0)
        rec = acct_receipts[a.id] + acct_contra_in[a.id]
        pmt = acct_payments[a.id] + acct_contra_out[a.id]
        closing = opening + rec - pmt
        total_cash_bank += closing
        cash_bank_accounts.append(
            {
                "id": a.id,
                "name": a.display_name,
                "account_type": a.account_type,
                "upi_vpa": a.upi_vpa,
                "opening_balance": round(opening, 2),
                "total_in": round(rec, 2),
                "total_out": round(pmt, 2),
                "closing_balance": round(closing, 2),
            }
        )

    # 5. Party Ledgers (Sundry Debtors & Creditors)
    sundry_debtors = []
    sundry_creditors = []
    total_debtors = 0.0
    total_creditors = 0.0
    for b in buyers:
        opening = float(getattr(b, "opening_balance", 0) or 0)
        if getattr(b, "opening_balance_type", "debit") == "credit":
            opening = -opening
        bal = round(opening + party_delta.get(b.id, 0.0), 2)
        if bal > 0.005:
            total_debtors += bal
            sundry_debtors.append({
                "ledger_id": b.id,
                "name": b.name,
                "opening": round(opening, 2),
                "period_dr": round(party_dr.get(b.id, 0.0), 2),
                "period_cr": round(party_cr.get(b.id, 0.0), 2),
                "balance": bal,
            })
        elif bal < -0.005:
            total_creditors += abs(bal)
            sundry_creditors.append({
                "ledger_id": b.id,
                "name": b.name,
                "opening": round(opening, 2),
                "period_dr": round(party_dr.get(b.id, 0.0), 2),
                "period_cr": round(party_cr.get(b.id, 0.0), 2),
                "balance": round(abs(bal), 2),
            })

    # 6. Inventory valuation (Closing Stock)
    inv_qty_by_product = {
        row.product_id: float(row.quantity or 0)
        for row in db.query(Inventory).filter(Inventory.company_id == cid).all()
    }
    closing_stock = round(
        sum(
            max(0.0, inv_qty_by_product.get(p.id, 0.0)) * float(p.purchase_price or p.price or 0)
            for p in products
            if getattr(p, "maintain_inventory", True)
        ),
        2,
    )

    journal_indirect_income = 0.0
    journal_indirect_expense = 0.0
    _income_kw = ("income", "revenue", "interest received", "commission received", "discount received", "other receipts")
    _expense_kw = (
        "expense",
        "rent",
        "salary",
        "wages",
        "depreciation",
        "interest paid",
        "charges",
        "freight",
        "travel",
        "office",
        "electricity",
        "utility",
        "maintenance",
        "marketing",
        "commission paid",
    )
    for jhead, jamt in journal_net.items():
        low = str(jhead or "").lower()
        if any(k in low for k in _income_kw) and jamt < 0:
            journal_indirect_income += abs(jamt)
        elif any(k in low for k in _expense_kw) and jamt > 0:
            journal_indirect_expense += jamt

    gross_profit = round(sales_taxable - purchase_taxable, 2)
    net_profit = round(gross_profit + journal_indirect_income - total_expenses - journal_indirect_expense, 2)

    # 7. Build Trial Balance rows (real accounts + drill-down links)
    trial_balance: list[dict] = []

    def _add_tb(
        group: str,
        head: str,
        amount: float,
        *,
        side_if_pos: str = "dr",
        drill_to: str | None = None,
        opening_debit: float = 0.0,
        opening_credit: float = 0.0,
        period_debit: float | None = None,
        period_credit: float | None = None,
    ):
        if abs(amount) < 0.005 and abs(opening_debit) < 0.005 and abs(opening_credit) < 0.005:
            return
        is_dr = (amount >= 0) if side_if_pos == "dr" else (amount < 0)
        closing_dr = round(abs(amount), 2) if is_dr and abs(amount) >= 0.005 else 0.0
        closing_cr = round(abs(amount), 2) if (not is_dr) and abs(amount) >= 0.005 else 0.0
        trial_balance.append(
            {
                "group": group,
                "head": head,
                "opening_debit": round(opening_debit, 2),
                "opening_credit": round(opening_credit, 2),
                "period_debit": round(closing_dr if period_debit is None else period_debit, 2),
                "period_credit": round(closing_cr if period_credit is None else period_credit, 2),
                "debit": closing_dr,
                "credit": closing_cr,
                "closing_debit": closing_dr,
                "closing_credit": closing_cr,
                "drill_to": drill_to,
            }
        )

    for ca in cash_bank_accounts:
        op = float(ca["opening_balance"] or 0)
        _add_tb(
            "Cash & Bank Accounts",
            ca["name"],
            ca["closing_balance"],
            side_if_pos="dr",
            drill_to="/cash-bank",
            opening_debit=max(0.0, op),
            opening_credit=max(0.0, -op),
            period_debit=float(ca["total_in"] or 0),
            period_credit=float(ca["total_out"] or 0),
        )
    for d in sundry_debtors:
        op = float(d.get("opening", 0) or 0)
        _add_tb(
            "Sundry Debtors (Receivables)",
            d["name"],
            d["balance"],
            side_if_pos="dr",
            drill_to=f"/ledgers/{d['ledger_id']}",
            opening_debit=max(0.0, op),
            opening_credit=max(0.0, -op),
            period_debit=float(d.get("period_dr", 0) or 0),
            period_credit=float(d.get("period_cr", 0) or 0),
        )
    for c in sundry_creditors:
        op = float(c.get("opening", 0) or 0)
        _add_tb(
            "Sundry Creditors (Payables)",
            c["name"],
            c["balance"],
            side_if_pos="cr",
            drill_to=f"/ledgers/{c['ledger_id']}",
            opening_debit=max(0.0, op),
            opening_credit=max(0.0, -op),
            period_debit=float(c.get("period_dr", 0) or 0),
            period_credit=float(c.get("period_cr", 0) or 0),
        )

    _add_tb("Sales Accounts", "Sales Revenue (Taxable)", sales_taxable, side_if_pos="cr", drill_to="/day-book")
    _add_tb("Purchase Accounts", "Purchases (Taxable)", purchase_taxable, side_if_pos="dr", drill_to="/day-book")
    _add_tb("Duties & Taxes", "Output GST Payable", sales_gst, side_if_pos="cr", drill_to="/tax-ledger")
    _add_tb("Duties & Taxes", "Input Tax Credit (ITC)", purchase_gst, side_if_pos="dr", drill_to="/tax-ledger")
    if tds_deducted > 0:
        _add_tb("Duties & Taxes", "TDS Payable (Supplier Deductions)", tds_deducted, side_if_pos="cr", drill_to="/tds")
    if tds_collected > 0:
        _add_tb("Duties & Taxes", "TDS Receivable (Customer Deductions)", tds_collected, side_if_pos="dr", drill_to="/tds")

    for cat, amt in sorted(expense_by_cat.items()):
        _add_tb("Indirect Expenses", cat, amt, side_if_pos="dr", drill_to="/accounting/expenses")

    for jhead, jamt in sorted(journal_net.items()):
        _add_tb("Journal / Capital Accounts", jhead, jamt, side_if_pos="dr", drill_to="/accounting/journal")

    total_dr = round(sum(r["debit"] for r in trial_balance), 2)
    total_cr = round(sum(r["credit"] for r in trial_balance), 2)
    diff = round(total_dr - total_cr, 2)
    if abs(diff) >= 0.01:
        _add_tb(
            "Capital & Opening Balance Diff",
            "Opening Equity / Retained Earnings",
            diff,
            side_if_pos="cr",
            drill_to="/accounting/journal",
        )
        total_dr = round(sum(r["debit"] for r in trial_balance), 2)
        total_cr = round(sum(r["credit"] for r in trial_balance), 2)

    # 8. Balance Sheet (Liabilities vs Assets)
    net_gst_payable = round(max(0.0, sales_gst - purchase_gst), 2)
    net_itc_asset = round(max(0.0, purchase_gst - sales_gst), 2)
    liabilities = [
        {"head": "Sundry Creditors (Payables)", "amount": round(total_creditors, 2), "drill_to": "/ledgers"},
        {"head": "Output GST Payable (Net)", "amount": net_gst_payable, "drill_to": "/tax-ledger"},
        {"head": "TDS Payable", "amount": round(tds_deducted, 2), "drill_to": "/tds"},
    ]
    if net_profit >= 0:
        liabilities.append({"head": "Net Profit (Current Period)", "amount": round(net_profit, 2), "drill_to": "/accounting"})
    assets = [
        {"head": "Cash & Bank Balances", "amount": round(max(0.0, total_cash_bank), 2), "drill_to": "/cash-bank"},
        {"head": "Sundry Debtors (Receivables)", "amount": round(total_debtors, 2), "drill_to": "/ledgers"},
        {"head": "Closing Stock (Inventory)", "amount": closing_stock, "drill_to": "/catalogue"},
        {"head": "Input Tax Credit (Net ITC)", "amount": net_itc_asset, "drill_to": "/tax-ledger"},
    ]
    if net_profit < 0:
        assets.append({"head": "Net Loss (Current Period)", "amount": round(abs(net_profit), 2), "drill_to": "/accounting"})
    total_assets = round(sum(a["amount"] for a in assets), 2)
    raw_liabilities = round(sum(l["amount"] for l in liabilities), 2)
    capital_reserves = round(total_assets - raw_liabilities, 2)
    liabilities.insert(0, {"head": "Capital & Reserves (Balancing)", "amount": capital_reserves, "drill_to": "/accounting/journal"})
    total_liabilities = round(sum(l["amount"] for l in liabilities), 2)

    total_open_dr = round(sum(r.get("opening_debit", 0.0) for r in trial_balance), 2)
    total_open_cr = round(sum(r.get("opening_credit", 0.0) for r in trial_balance), 2)
    total_per_dr = round(sum(r.get("period_debit", 0.0) for r in trial_balance), 2)
    total_per_cr = round(sum(r.get("period_credit", 0.0) for r in trial_balance), 2)
    return {
        "currency_code": active_company.currency_code or "INR",
        "from_date": from_date.isoformat() if from_date else None,
        "to_date": to_date.isoformat() if to_date else None,
        "pnl": {
            "sales_taxable": round(sales_taxable, 2),
            "sales_gst": round(sales_gst, 2),
            "sales_gross": round(sales_gross, 2),
            "purchase_taxable": round(purchase_taxable, 2),
            "purchase_gst": round(purchase_gst, 2),
            "purchase_gross": round(purchase_gross, 2),
            "gross_profit": gross_profit,
            "journal_indirect_income": round(journal_indirect_income, 2),
            "journal_indirect_expense": round(journal_indirect_expense, 2),
            "total_expenses": round(total_expenses, 2),
            "expenses_by_category": [
                {"category": k, "amount": round(v, 2)} for k, v in sorted(expense_by_cat.items(), key=lambda x: -x[1])
            ],
            "net_profit": net_profit,
        },
        "trial_balance": trial_balance,
        "trial_totals": {
            "opening_debit": total_open_dr,
            "opening_credit": total_open_cr,
            "period_debit": total_per_dr,
            "period_credit": total_per_cr,
            "debit": total_dr,
            "credit": total_cr,
            "balanced": abs(total_dr - total_cr) < 0.05,
        },
        "balance_sheet": {
            "liabilities": liabilities,
            "assets": assets,
            "total_liabilities": total_liabilities,
            "total_assets": total_assets,
        },
        "cash_bank_accounts": cash_bank_accounts,
        "total_cash_bank": round(total_cash_bank, 2),
        "sundry_debtors": sundry_debtors,
        "sundry_creditors": sundry_creditors,
        "total_debtors": round(total_debtors, 2),
        "total_creditors": round(total_creditors, 2),
        "closing_stock": closing_stock,
    }


@router.get("/accounting-books/pdf", include_in_schema=False)
def export_accounting_books_pdf(
    report: Literal["all", "trial_balance", "pnl", "balance_sheet"] = Query("all"),
    from_date: date | None = Query(None),
    to_date: date | None = Query(None),
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Export Trial Balance, Profit & Loss, or Balance Sheet as a Tally-style PDF."""
    import html as html_lib
    from io import BytesIO
    from fastapi.responses import StreamingResponse
    from src.services.pdf_paper import render_pdf

    books = get_accounting_books(
        from_date=from_date,
        to_date=to_date,
        db=db,
        _=current_user,
        active_company=active_company,
    )
    ccy = html_lib.escape(str(books.get("currency_code") or "INR"))
    comp_name = html_lib.escape(str(active_company.name or "Company"))
    period_label = (
        f"{from_date.isoformat()} to {to_date.isoformat()}"
        if from_date and to_date
        else (f"From {from_date.isoformat()}" if from_date else (f"Up to {to_date.isoformat()}" if to_date else "All Dates"))
    )

    def _f(v: float) -> str:
        return f"{ccy} {float(v or 0):,.2f}"

    sections: list[str] = []

    if report in ("all", "trial_balance"):
        tb_rows = "".join(
            f"<tr><td>{html_lib.escape(r['group'])}</td><td>{html_lib.escape(r['head'])}</td>"
            f"<td class='tr'>{_f(r['debit']) if r['debit'] else ''}</td>"
            f"<td class='tr'>{_f(r['credit']) if r['credit'] else ''}</td></tr>"
            for r in books["trial_balance"]
        )
        tt = books["trial_totals"]
        sections.append(
            f"""
            <h3>Trial Balance</h3>
            <table>
              <thead><tr><th>Group</th><th>Particulars</th><th class='tr'>Debit</th><th class='tr'>Credit</th></tr></thead>
              <tbody>
                {tb_rows}
                <tr class='tot'><td colspan='2' class='tr'>Grand Total</td><td class='tr'>{_f(tt['debit'])}</td><td class='tr'>{_f(tt['credit'])}</td></tr>
              </tbody>
            </table>
            """
        )

    if report in ("all", "pnl"):
        p = books["pnl"]
        exp_rows = "".join(
            f"<tr><td>{html_lib.escape(e['category'])}</td><td class='tr'>{_f(e['amount'])}</td></tr>"
            for e in p["expenses_by_category"]
        )
        sections.append(
            f"""
            <h3>Profit &amp; Loss Account</h3>
            <table>
              <thead><tr><th>Particulars</th><th class='tr'>Amount</th></tr></thead>
              <tbody>
                <tr><td>Sales Revenue (Taxable)</td><td class='tr'>{_f(p['sales_taxable'])}</td></tr>
                <tr><td>Less: Purchases (Taxable)</td><td class='tr'>{_f(p['purchase_taxable'])}</td></tr>
                <tr class='tot'><td>Gross Profit</td><td class='tr'>{_f(p['gross_profit'])}</td></tr>
                {f"<tr><td>Add: Indirect Income (Journal)</td><td class='tr'>{_f(p['journal_indirect_income'])}</td></tr>" if p.get('journal_indirect_income') else ""}
                {exp_rows}
                {f"<tr><td>Indirect Expenses (Journal)</td><td class='tr'>{_f(p['journal_indirect_expense'])}</td></tr>" if p.get('journal_indirect_expense') else ""}
                <tr class='tot'><td>Net Profit / (Loss)</td><td class='tr'>{_f(p['net_profit'])}</td></tr>
              </tbody>
            </table>
            """
        )

    if report in ("all", "balance_sheet"):
        bs = books["balance_sheet"]
        liab_rows = "".join(
            f"<tr><td>{html_lib.escape(l['head'])}</td><td class='tr'>{_f(l['amount'])}</td></tr>"
            for l in bs["liabilities"]
        )
        asset_rows = "".join(
            f"<tr><td>{html_lib.escape(a['head'])}</td><td class='tr'>{_f(a['amount'])}</td></tr>"
            for a in bs["assets"]
        )
        sections.append(
            f"""
            <h3>Balance Sheet</h3>
            <div class='bs-grid'>
              <table>
                <thead><tr><th>Liabilities</th><th class='tr'>Amount</th></tr></thead>
                <tbody>{liab_rows}<tr class='tot'><td>Total Liabilities</td><td class='tr'>{_f(bs['total_liabilities'])}</td></tr></tbody>
              </table>
              <table>
                <thead><tr><th>Assets</th><th class='tr'>Amount</th></tr></thead>
                <tbody>{asset_rows}<tr class='tot'><td>Total Assets</td><td class='tr'>{_f(bs['total_assets'])}</td></tr></tbody>
              </table>
            </div>
            """
        )

    html = f"""<!DOCTYPE html>
<html><head><meta charset='utf-8'/><title>Accounting Books - {comp_name}</title>
<style>
  @page {{ size: A4; margin: 10mm; }}
  body {{ font-family: Arial, Helvetica, sans-serif; font-size: 9pt; color: #000; }}
  .hdr {{ text-align: center; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 10px; }}
  .hdr h2 {{ margin: 0; font-size: 13pt; }}
  .hdr p {{ margin: 2px 0 0; font-size: 8.5pt; }}
  h3 {{ margin: 12px 0 4px; font-size: 10.5pt; border-bottom: 1px solid #000; padding-bottom: 2px; }}
  table {{ width: 100%; border-collapse: collapse; margin-bottom: 10px; }}
  th, td {{ border: 1px solid #000; padding: 4px 6px; text-align: left; }}
  th {{ background: #f3f4f6; font-weight: 700; }}
  .tr {{ text-align: right; }}
  .tot td {{ font-weight: 700; background: #f9fafb; }}
  .bs-grid {{ display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }}
</style></head>
<body>
  <div class='hdr'><h2>{comp_name}</h2><p>Accounting Statements &middot; Period: {html_lib.escape(period_label)}</p></div>
  {"".join(sections)}
</body></html>"""

    pdf_bytes = render_pdf(html, "a4")
    fname = f"accounting-{report}.pdf"
    return StreamingResponse(
        BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/{ledger_id}", response_model=LedgerOut)
def get_ledger(
    ledger_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    ledger = _get_ledger_or_404(db, ledger_id, company_id)
    return _serialize_ledger(db, ledger, company_id=company_id)

@router.get("/{ledger_id}/unpaid-invoices", response_model=list[OutstandingInvoiceOut])
def list_unpaid_invoices(
    ledger_id: int,
    voucher_type: str = Query("receipt", pattern="^(receipt|payment)$"),
    amount: float | None = Query(None, gt=0),
    payment_id: int | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    _get_ledger_or_404(db, ledger_id, company_id)

    rows = get_outstanding_invoices_for_ledger(
        db,
        ledger_id,
        voucher_type=voucher_type,
        exclude_payment_id=payment_id,
        company_id=company_id,
    )
    suggestions = auto_allocate_outstanding_invoices(rows, amount) if amount is not None else {}

    return [
        OutstandingInvoiceOut(
            id=invoice.id,
            invoice_number=invoice.invoice_number,
            invoice_date=invoice.invoice_date,
            due_date=invoice.due_date,
            total_amount=float(invoice.total_amount or 0),
            taxable_amount=float(invoice.taxable_amount or 0),
            paid_amount=summary.paid_amount,
            tds_amount=summary.tds_amount,
            remaining_amount=summary.remaining_amount,
            outstanding_amount=summary.outstanding_amount,
            payment_status=summary.payment_status,
            due_in_days=summary.due_in_days,
            suggested_allocation_amount=suggestions.get(invoice.id),
        )
        for invoice, summary in rows
    ]


@router.put("/{ledger_id}", response_model=LedgerOut)
def update_ledger(
    ledger_id: int,
    payload: LedgerCreate,
    db: Session = Depends(get_tenant_db),
  current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
  active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    ledger = _get_ledger_or_404(db, ledger_id, company_id)

    gst = payload.gst
    if gst:
        gst_owner_query = db.query(Ledger).filter(
            Ledger.gst == gst, Ledger.id != ledger_id, Ledger.deleted_at.is_(None)
        )
        if company_id is not None:
          gst_owner_query = gst_owner_query.filter(company_scope(Ledger.company_id, company_id))
        gst_owner = gst_owner_query.first()
        if gst_owner:
            raise HTTPException(status_code=400, detail="Ledger with this GST already exists")

    ledger.name = payload.name.strip()
    if "contact_person" in payload.model_fields_set:
        ledger.contact_person = payload.contact_person.strip() if payload.contact_person else None
    # Address and phone are optional (#955). One left out of the request keeps
    # what is saved; an explicit blank or null clears it.
    if "address" in payload.model_fields_set:
        ledger.address = payload.address
    ledger.gst = gst
    ledger.pan = payload.pan
    ledger.party_type = payload.party_type
    if "account_type" in payload.model_fields_set:
        ledger.account_type = payload.account_type
    if "customer_segment" in payload.model_fields_set:
        ledger.customer_segment = payload.customer_segment.strip() if payload.customer_segment else None
    if payload.tcs_declaration_received is not None:
        ledger.tcs_declaration_received = payload.tcs_declaration_received
    if "phone_number" in payload.model_fields_set:
        ledger.phone_number = payload.phone_number
    ledger.email = payload.email.strip() if payload.email else None
    ledger.website = payload.website.strip() if payload.website else None
    ledger.bank_name = payload.bank_name.strip() if payload.bank_name else None
    ledger.branch_name = payload.branch_name.strip() if payload.branch_name else None
    ledger.account_name = payload.account_name.strip() if payload.account_name else None
    ledger.account_number = payload.account_number.strip() if payload.account_number else None
    ledger.ifsc_code = payload.ifsc_code.strip().upper() if payload.ifsc_code else None
    # A client that does not send the field keeps the stored opening balance; an explicit
    # null or 0 still removes it.
    if "opening_balance" in payload.model_fields_set:
      _sync_opening_balance(db, ledger.id, payload.opening_balance, current_user.id, company_id=company_id)

    try:
      db.commit()
    except IntegrityError as exc:
      db.rollback()
      if "ix_buyers_gst" in str(exc.orig) or "buyers_gst_key" in str(exc.orig):
        raise HTTPException(
          status_code=400,
          detail="Buyer with this GST already exists. Run latest migrations to enable per-company GST uniqueness.",
        )
      raise
    db.refresh(ledger)
    return _serialize_ledger(db, ledger, company_id=company_id)


@router.delete("/{ledger_id}")
def delete_ledger(
    ledger_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    ledger = _get_ledger_or_404(db, ledger_id, company_id)

    # A ledger with entries is only deleted together with them, through
    # delete-with-entries below, which the UI asks for after a warning.
    has_invoices_query = db.query(Invoice.id).filter(Invoice.ledger_id == ledger_id)
    if company_id is not None:
        has_invoices_query = has_invoices_query.filter(company_scope(Invoice.company_id, company_id))
    has_invoices = has_invoices_query.first()
    if has_invoices:
        raise HTTPException(status_code=400, detail="Cannot delete ledger linked to invoices")

    has_quotations_query = db.query(Quotation.id).filter(Quotation.ledger_id == ledger_id)
    if company_id is not None:
        has_quotations_query = has_quotations_query.filter(Quotation.company_id == company_id)
    if has_quotations_query.first():
        raise HTTPException(status_code=400, detail="Cannot delete ledger linked to quotations")

    has_challans_query = db.query(DeliveryChallan.id).filter(DeliveryChallan.ledger_id == ledger_id)
    if company_id is not None:
        has_challans_query = has_challans_query.filter(DeliveryChallan.company_id == company_id)
    if has_challans_query.first():
        raise HTTPException(status_code=400, detail="Cannot delete ledger linked to delivery challans")

    has_payments_query = db.query(Payment.id).filter(Payment.ledger_id == ledger_id)
    if company_id is not None:
        has_payments_query = has_payments_query.filter(company_scope(Payment.company_id, company_id))
    has_payments = has_payments_query.first()
    if has_payments:
        raise HTTPException(status_code=400, detail="Cannot delete ledger linked to payments")

    # A cancelled note stays on the ledger it was issued to (#800), even after
    # its invoice moves to another party.
    has_credit_notes_query = db.query(CreditNote.id).filter(CreditNote.ledger_id == ledger_id)
    if company_id is not None:
        has_credit_notes_query = has_credit_notes_query.filter(company_scope(CreditNote.company_id, company_id))
    if has_credit_notes_query.first():
        raise HTTPException(status_code=400, detail="Cannot delete ledger linked to credit notes")

    db.delete(ledger)
    db.commit()
    return {"message": "Ledger deleted"}


# Both routes below are include_in_schema=False so that they never become MCP tools
# (see src/mcp_server/registry.py): cancelling every document of a party is a step a
# person takes in the UI, after reading what it does.
@router.get("/{ledger_id}/delete-preview", response_model=LedgerDeletePreviewOut, include_in_schema=False)
def preview_delete_ledger(
    ledger_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """What deleting the ledger cancels, for the warning dialog (#1050)."""
    company_id = getattr(active_company, "id", None)
    ledger = _get_ledger_or_404(db, ledger_id, company_id)
    counts, earlier_months = preview_ledger_deletion(db, ledger, company_id)
    return LedgerDeletePreviewOut(
        ledger_id=ledger.id,
        ledger_name=ledger.name,
        has_entries=ledger_has_documents(db, ledger.id, company_id),
        to_cancel=LedgerEntryCountsOut(**counts.as_dict()),
        has_invoices_from_earlier_months=earlier_months,
    )


@router.post("/{ledger_id}/delete-with-entries", response_model=LedgerDeleteWithEntriesOut, include_in_schema=False)
def delete_ledger_with_entries_route(
    ledger_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(require_company_role(UserRole.admin)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Cancel everything live on the ledger and hide it, in one transaction (#1050).

    Admins only. If any document refuses to cancel, nothing changes and the 409
    names that document.
    """
    company_id = getattr(active_company, "id", None)
    ledger = _get_ledger_or_404(db, ledger_id, company_id)
    try:
        counts = delete_ledger_with_entries(db, ledger, company_id, current_user.id)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        logger.exception("Error deleting ledger %s with its entries", ledger_id)
        db.rollback()
        raise HTTPException(status_code=500, detail="Failed to delete the ledger")

    track(
        "ledger_deleted_with_entries",
        distinct_id_for(current_user),
        {"ledger_id": ledger_id, **counts.as_dict()},
    )
    return LedgerDeleteWithEntriesOut(
        message="Ledger deleted and its entries cancelled",
        cancelled=LedgerEntryCountsOut(**counts.as_dict()),
    )


@router.get("/{ledger_id}/statement", response_model=LedgerStatementOut)
def get_ledger_statement(
    ledger_id: int,
    from_date: date | None = Query(None),
    to_date: date | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    fy_label: str | None = None
    financial_year_id: int | None = None
    if from_date is None or to_date is None:
        active_fy = get_active_fy(db, company_id=company_id)
        if active_fy is None:
            raise HTTPException(
                status_code=400,
                detail="No active financial year found. Please provide from_date and to_date, or activate a financial year.",
            )
        from_date = active_fy.start_date
        to_date = active_fy.end_date
        fy_label = active_fy.label
        financial_year_id = active_fy.id

    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    ledger = _get_ledger_or_404(db, ledger_id, company_id)

    statement_data = _build_ledger_statement_data(db, ledger, from_date, to_date, company_id=company_id)

    return LedgerStatementOut(
        ledger=ledger,
        from_date=from_date,
        to_date=to_date,
        opening_balance=statement_data.opening_balance,
        period_debit=statement_data.period_debit,
        period_credit=statement_data.period_credit,
        closing_balance=statement_data.closing_balance,
        entries=statement_data.entries,
        fy_label=fy_label,
        financial_year_id=financial_year_id,
    )


@router.get("/{ledger_id}/statement/pdf")
def download_ledger_statement_pdf(
    ledger_id: int,
    from_date: date = Query(...),
    to_date: date = Query(...),
    paper: ReportPaper | None = Query(None),
    exclude_keys: str | None = Query(None),
    entry_type: str | None = Query(None),
    hide_invoices: bool = Query(False),
    hide_payments: bool = Query(False),
    search: str | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    # The rendering itself lives in src/services/share_documents so that the owner's
    # copy and the copy a customer downloads from a public share link are
    # byte-for-byte the same document. Do not inline it back here.
    company_id = active_company.id
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    ledger = get_shared_ledger(db, company_id, ledger_id)
    if not ledger:
        raise HTTPException(status_code=404, detail=f"Ledger {ledger_id} not found")

    buf = render_statement_pdf(
        db, company_id, ledger_id, from_date, to_date,
        paper=resolve_paper(paper, active_company, report=True),
        exclude_keys=exclude_keys,
        entry_type=entry_type,
        hide_invoices=hide_invoices,
        hide_payments=hide_payments,
        search=search,
    )
    filename = _statement_filename(ledger, from_date, to_date, "pdf")

    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/{ledger_id}/statement/send-whatsapp", include_in_schema=False)
def send_ledger_statement_whatsapp(
    ledger_id: int,
    from_date: date = Query(...),
    to_date: date = Query(...),
    payload: dict | None = None,
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    from src.services.whatsapp_sender import send_document_whatsapp

    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")
    ledger = get_shared_ledger(db, active_company.id, ledger_id)
    if not ledger:
        raise HTTPException(status_code=404, detail=f"Ledger {ledger_id} not found")
    buf = render_statement_pdf(
        db, active_company.id, ledger_id, from_date, to_date,
        paper=resolve_paper(paper, active_company, report=True),
    )
    filename = _statement_filename(ledger, from_date, to_date, "pdf")
    return send_document_whatsapp(
        db,
        active_company,
        ledger_id=ledger_id,
        explicit_phone=(payload or {}).get("phone"),
        custom_message=(payload or {}).get("message"),
        default_caption=f"Hello {ledger.name}, please find attached your Account Statement ({from_date} to {to_date}) from {active_company.name}.",
        pdf_bytes=buf.getvalue(),
        filename=filename,
    )


@router.post("/{ledger_id}/statement/send-whatsapp", include_in_schema=False)
def send_ledger_statement_whatsapp(
    ledger_id: int,
    from_date: date = Query(...),
    to_date: date = Query(...),
    payload: dict | None = None,
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    from src.services.whatsapp_sender import send_document_whatsapp

    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")
    ledger = get_shared_ledger(db, active_company.id, ledger_id)
    if not ledger:
        raise HTTPException(status_code=404, detail=f"Ledger {ledger_id} not found")
    buf = render_statement_pdf(
        db, active_company.id, ledger_id, from_date, to_date,
        paper=resolve_paper(paper, active_company, report=True),
    )
    filename = _statement_filename(ledger, from_date, to_date, "pdf")
    return send_document_whatsapp(
        db,
        active_company,
        ledger_id=ledger_id,
        explicit_phone=(payload or {}).get("phone"),
        custom_message=(payload or {}).get("message"),
        default_caption=f"Hello {ledger.name}, please find attached your Account Statement ({from_date} to {to_date}) from {active_company.name}.",
        pdf_bytes=buf.getvalue(),
        filename=filename,
    )


@router.get("/{ledger_id}/statement/csv")
def download_ledger_statement_csv(
    ledger_id: int,
    from_date: date = Query(...),
    to_date: date = Query(...),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    ledger = _get_ledger_or_404(db, ledger_id, company_id)
    # The same builder as the JSON statement and the PDF, so all three agree.
    statement_data = _build_ledger_statement_data(db, ledger, from_date, to_date, company_id=company_id)

    csv_buffer = StringIO(newline="")
    writer = csv.writer(csv_buffer)
    writer.writerow(["Date", "Voucher Type", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"])

    # The running balance is summed in Decimal. In floats a settled account does
    # not come back to zero (0.10 + 0.20 - 0.30 leaves 5.5e-17), and that residue
    # would print as "0.00 Cr".
    balance = Decimal(str(statement_data.opening_balance))
    writer.writerow([from_date.isoformat(), "", "", "Opening Balance", "", "", *_statement_balance_cells(balance)])

    for entry in statement_data.entries:
        balance += Decimal(str(entry.debit)) - Decimal(str(entry.credit))
        writer.writerow([
            entry.date.date().isoformat(),
            entry.voucher_type,
            entry.reference_number or "",
            entry.particulars,
            f"{entry.debit:.2f}" if entry.debit > 0 else "",
            f"{entry.credit:.2f}" if entry.credit > 0 else "",
            *_statement_balance_cells(balance),
        ])

    writer.writerow([])
    writer.writerow([
        "",
        "",
        "",
        "Totals",
        f"{statement_data.period_debit:.2f}",
        f"{statement_data.period_credit:.2f}",
        *_statement_balance_cells(Decimal(f"{statement_data.closing_balance:.2f}")),
    ])

    csv_bytes = csv_buffer.getvalue().encode("utf-8-sig")
    filename = _statement_filename(ledger, from_date, to_date, "csv")

    return StreamingResponse(
        BytesIO(csv_bytes),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# Ledger address endpoints
# ---------------------------------------------------------------------------

def _get_ledger_or_404(db: Session, ledger_id: int, company_id: int | None) -> Ledger:
    """A live ledger of the company. A deleted one (#1050) is not found: its
    documents keep its name, but the ledger itself is gone from every screen."""
    query = db.query(Ledger).filter(Ledger.id == ledger_id, Ledger.deleted_at.is_(None))
    if company_id is not None:
        query = query.filter(company_scope(Ledger.company_id, company_id))
    ledger = query.first()
    if not ledger:
        raise HTTPException(status_code=404, detail=f"Ledger {ledger_id} not found")
    return ledger


@router.get("/{ledger_id}/addresses/", response_model=list[LedgerAddressOut])
def list_ledger_addresses(
    ledger_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """List all saved addresses for a ledger."""
    company_id = active_company.id
    _get_ledger_or_404(db, ledger_id, company_id)
    return (
        db.query(LedgerAddress)
        .filter(LedgerAddress.ledger_id == ledger_id, LedgerAddress.company_id == company_id)
        .order_by(LedgerAddress.is_default.desc(), LedgerAddress.created_at.asc())
        .all()
    )


@router.post("/{ledger_id}/addresses/", response_model=LedgerAddressOut, status_code=201)
def create_ledger_address(
    ledger_id: int,
    payload: LedgerAddressCreate,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Create a new saved address for a ledger."""
    company_id = active_company.id
    _get_ledger_or_404(db, ledger_id, company_id)
    addr = LedgerAddress(
        ledger_id=ledger_id,
        company_id=company_id,
        label=payload.label,
        address=payload.address,
        is_default=payload.is_default,
    )
    db.add(addr)
    db.commit()
    db.refresh(addr)
    return addr


@router.put("/{ledger_id}/addresses/{address_id}", response_model=LedgerAddressOut)
def update_ledger_address(
    ledger_id: int,
    address_id: int,
    payload: LedgerAddressUpdate,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Update a saved ledger address."""
    company_id = active_company.id
    _get_ledger_or_404(db, ledger_id, company_id)
    addr = db.query(LedgerAddress).filter(
        LedgerAddress.id == address_id,
        LedgerAddress.ledger_id == ledger_id,
        LedgerAddress.company_id == company_id,
    ).first()
    if not addr:
        raise HTTPException(status_code=404, detail="Address not found")
    if payload.label is not None:
        addr.label = payload.label
    if payload.address is not None:
        addr.address = payload.address
    if payload.is_default is not None:
        addr.is_default = payload.is_default
    db.commit()
    db.refresh(addr)
    return addr


@router.delete("/{ledger_id}/addresses/{address_id}", status_code=204)
def delete_ledger_address(
    ledger_id: int,
    address_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Delete a saved ledger address."""
    company_id = active_company.id
    _get_ledger_or_404(db, ledger_id, company_id)
    addr = db.query(LedgerAddress).filter(
        LedgerAddress.id == address_id,
        LedgerAddress.ledger_id == ledger_id,
        LedgerAddress.company_id == company_id,
    ).first()
    if not addr:
        raise HTTPException(status_code=404, detail="Address not found")
    db.delete(addr)
    db.commit()


# ═══════════════════════════════════════════════════════════════════════════
#  Tax Ledger CSV & PDF Exports
# ═══════════════════════════════════════════════════════════════════════════


@router.get("/tax-ledger/csv")
def download_tax_ledger_csv(
    from_date: date = Query(...),
    to_date: date = Query(...),
    voucher_type: str | None = Query(None, pattern="^(sales|purchase)$"),
    gst_rate: float | None = Query(None, ge=0, allow_inf_nan=False),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    result = _build_full_tax_ledger(db, from_date, to_date, voucher_type, gst_rate, company_id)

    csv_buffer = StringIO(newline="")
    writer = csv.writer(csv_buffer)
    writer.writerow([
        "Date", "Voucher Number", "Voucher Type", "Party Name", "GSTIN",
        "Taxable Value", "CGST", "SGST", "IGST", "CESS", "Total Amount",
    ])

    for entry in result.entries:
        total_amount = entry.taxable_amount + entry.debit_cgst + entry.debit_sgst + entry.debit_igst + \
            entry.credit_cgst + entry.credit_sgst + entry.credit_igst
        writer.writerow([
            entry.date.date().isoformat(),
            entry.reference_number,
            entry.voucher_type,
            entry.ledger_name,
            entry.ledger_gst or "",
            f"{entry.taxable_amount:.2f}",
            f"{entry.debit_cgst + entry.credit_cgst:.2f}",
            f"{entry.debit_sgst + entry.credit_sgst:.2f}",
            f"{entry.debit_igst + entry.credit_igst:.2f}",
            "0.00",
            f"{total_amount:.2f}",
        ])

    csv_bytes = csv_buffer.getvalue().encode("utf-8-sig")
    filename = f"tax_ledger_{from_date}_{to_date}.csv"

    return StreamingResponse(
        BytesIO(csv_bytes),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/tax-ledger/pdf")
def download_tax_ledger_pdf(
    from_date: date = Query(...),
    to_date: date = Query(...),
    voucher_type: str | None = Query(None, pattern="^(sales|purchase)$"),
    gst_rate: float | None = Query(None, ge=0, allow_inf_nan=False),
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    company = active_company if company_id is not None else legacy_default_company(db)
    currency = company.currency_code if company and company.currency_code else "INR"
    resolved_paper = resolve_paper(paper, company, report=True)
    result = _build_full_tax_ledger(db, from_date, to_date, voucher_type, gst_rate, company_id)
    totals = _build_tax_ledger_totals(result.entries)

    html = _build_tax_ledger_pdf_html(
        company=company,
        from_date=from_date,
        to_date=to_date,
        entries=result.entries,
        totals=totals,
        liability=result.liability,
        currency=currency,
        paper=resolved_paper,
    )

    pdf_bytes = render_pdf(html, resolved_paper)
    buf = BytesIO(pdf_bytes)
    filename = f"tax_ledger_{from_date}_{to_date}.pdf"

    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/{ledger_id}/statement/send-whatsapp", include_in_schema=False)
def send_ledger_statement_whatsapp(
    ledger_id: int,
    from_date: date = Query(...),
    to_date: date = Query(...),
    payload: dict | None = None,
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    from src.services.whatsapp_sender import send_document_whatsapp

    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")
    ledger = get_shared_ledger(db, active_company.id, ledger_id)
    if not ledger:
        raise HTTPException(status_code=404, detail=f"Ledger {ledger_id} not found")
    buf = render_statement_pdf(
        db, active_company.id, ledger_id, from_date, to_date,
        paper=resolve_paper(paper, active_company, report=True),
    )
    filename = _statement_filename(ledger, from_date, to_date, "pdf")
    return send_document_whatsapp(
        db,
        active_company,
        ledger_id=ledger_id,
        explicit_phone=(payload or {}).get("phone"),
        custom_message=(payload or {}).get("message"),
        default_caption=f"Hello {ledger.name}, please find attached your Account Statement ({from_date} to {to_date}) from {active_company.name}.",
        pdf_bytes=buf.getvalue(),
        filename=filename,
    )




@router.get("/tax-ledger/gstr1/validate", response_model=Gstr1ValidationResult)
def gstr1_validate(
    from_date: date = Query(...),
    to_date: date = Query(...),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Validate GSTR-1 data for the given period."""
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    invoices = _gstr1_invoice_query(db, from_date, to_date, company_id)
    # GSTR-1 reports outward supplies only. Purchase invoices are reported
    # through the inward-supply workflow and must not block this filing.
    invoices = [inv for inv in invoices if inv.voucher_type == "sales"]
    errors: list[Gstr1ValidationError] = []
    seen_numbers: dict[str, list[int]] = {}
    company_gstin = active_company.gst if active_company else None
    company_pos = _derive_place_of_supply(company_gstin)

    # Not about any one document, so it has no number to show against it.
    company_error = _company_gstin_error(company_gstin)
    if company_error:
        errors.append(Gstr1ValidationError(
            invoice_number="", field="Company GSTIN", message=company_error, severity="error",
        ))
    period_error = _gstr1_period_error(from_date, to_date)
    if period_error:
        errors.append(Gstr1ValidationError(invoice_number="", field="Period", message=period_error, severity="error"))

    for inv in invoices:
        inv_num = inv.invoice_number or f"INV-{inv.id}"

        # Track for duplicates
        seen_numbers.setdefault(inv_num, []).append(inv.id)

        if not is_gstr1_document_number(inv_num):
            errors.append(Gstr1ValidationError(
                invoice_number=inv_num, field="Invoice Number",
                message=f"GSTR-1 needs a number of {GSTR1_DOCUMENT_NUMBER_RULE}",
                severity="error",
            ))

        # Only its number reaches the file, so nothing else on it can block one.
        if _is_zero_value_invoice(inv):
            errors.append(Gstr1ValidationError(
                invoice_number=inv_num, field="Taxable Value",
                message="Zero value, so it's counted in Table 13 (documents issued) and left out of every other table",
                severity="warning",
            ))
            continue

        # GSTIN validation. A missing buyer GSTIN is a legitimate B2C supply
        # (filed under B2CS/B2CL), so it is a warning — not a blocking error.
        # A present-but-invalid GSTIN is a real error that must be fixed.
        ledger_gst = (inv.ledger_gst or "").strip().upper()
        gstin_error = _buyer_gstin_filing_error(ledger_gst)
        if not ledger_gst:
            errors.append(Gstr1ValidationError(
                invoice_number=inv_num, field="GSTIN",
                message="No GSTIN — will be filed as B2C (B2CS/B2CL)", severity="warning",
            ))
        elif gstin_error:
            errors.append(Gstr1ValidationError(
                invoice_number=inv_num, field="GSTIN",
                message=gstin_error, severity="error",
            ))

        # HSN checks
        for item in inv.items:
            hsn_err = _validate_hsn(item.hsn_sac)
            if hsn_err:
                errors.append(Gstr1ValidationError(
                    invoice_number=inv_num,
                    field=f"HSN (item #{item.id})",
                    message=hsn_err,
                    severity="error",
                ))

            off_list = _hsn_off_gst_list(item.hsn_sac)
            if off_list:
                errors.append(Gstr1ValidationError(
                    invoice_number=inv_num,
                    field=f"HSN (item #{item.id})",
                    # The line keeps its own copy of the code, so fixing the product isn't enough.
                    message=f"{off_list}. Correct it on the product, then save this invoice again",
                    severity="error",
                ))

            # Table 12 takes the rate verbatim and accepts only the GST slabs,
            # so a rate like 17.99 gets the whole HSN summary rejected.
            if not is_gst_rate_slab(item.gst_rate):
                errors.append(Gstr1ValidationError(
                    invoice_number=inv_num,
                    field=f"GST Rate (item #{item.id})",
                    message=f"{float(item.gst_rate or 0):g}% is not a GST slab — the portal rejects the HSN summary",
                    severity="error",
                ))

        for field, message in _invoice_filing_errors(inv, company_gstin, company_pos):
            errors.append(Gstr1ValidationError(invoice_number=inv_num, field=field, message=message, severity="error"))

        # Place of supply (derived from company GST)
        pos = _derive_place_of_supply(inv.company_gst)
        if pos == "00":
            errors.append(Gstr1ValidationError(
                invoice_number=inv_num, field="Place of Supply",
                message="Cannot determine Place of Supply from company GSTIN",
                severity="warning",
            ))

    # Duplicate invoice numbers
    for num, ids in seen_numbers.items():
        if len(ids) > 1:
            errors.append(Gstr1ValidationError(
                invoice_number=num, field="Invoice Number",
                message=f"Duplicate invoice number: {num}", severity="error",
            ))

    credit_notes = _gstr1_credit_notes(db, from_date, to_date, company_id, include_expired=True)
    invoices_by_id = _note_invoices(db, credit_notes, company_id)
    for cn in credit_notes:
        cn_num = cn.credit_note_number or f"CN-{cn.id}"
        deadline_warnings = _note_deadline_warnings(cn, invoices_by_id)
        for message in deadline_warnings:
            errors.append(Gstr1ValidationError(
                invoice_number=cn_num, field="Section 34 deadline", message=message, severity="warning",
            ))
        for field, message in _note_filing_errors(cn, invoices_by_id, company_pos):
            errors.append(Gstr1ValidationError(invoice_number=cn_num, field=field, message=message, severity="error"))
        if not _is_zero_value_note(cn) and not deadline_warnings:
            for item in cn.items:
                off_list = _hsn_off_gst_list(_note_item_hsn(item))
                if off_list:
                    errors.append(Gstr1ValidationError(
                        invoice_number=cn_num,
                        field=f"HSN (item #{item.id})",
                        message=f"{off_list}. {_note_line_fix(cn_num, item, invoices_by_id, 'correct the HSN')}",
                        severity="error",
                    ))

    # Cancelled, so it cannot be fixed and files nothing, but Table 13 cannot take it.
    for number in _gstr1_cancelled_numbers(db, from_date, to_date, company_id):
        if not is_gstr1_document_number(number):
            errors.append(Gstr1ValidationError(
                invoice_number=number, field="Invoice Number",
                message=f"Cancelled, and left out of Table 13: GSTR-1 needs a number of {GSTR1_DOCUMENT_NUMBER_RULE}",
                severity="warning",
            ))
    for number in _gstr1_cancelled_credit_note_numbers(db, from_date, to_date, company_id):
        if not is_gstr1_document_number(number):
            errors.append(Gstr1ValidationError(
                invoice_number=number, field="Credit Note Number",
                message=f"Cancelled, and left out of Table 13: GSTR-1 needs a number of {GSTR1_DOCUMENT_NUMBER_RULE}",
                severity="warning",
            ))

    filed_sales = _filed_sales(invoices)
    zero_rate_count, zero_rate_value = _zero_rate_sales(filed_sales)
    if zero_rate_count:
        errors.append(Gstr1ValidationError(
            invoice_number="", field="0% sales", severity="warning",
            message=(
                f"{zero_rate_count} invoice(s) have {zero_rate_value:,.2f} of sales at 0%. The file reports them "
                "at rate 0 in B2B, B2CL or B2CS, as taxable supplies. If any are nil-rated, exempt or non-GST "
                "(Table 8), or zero-rated (Table 6), this file doesn't include those tables, so check with your "
                "accountant and correct them on the portal."
            ),
        ))

    credit_notes = [cn for cn in credit_notes if not _note_deadline_warnings(cn, invoices_by_id)]
    errors.extend(_negative_row_warnings(
        _b2cs_rows(filed_sales, credit_notes, invoices_by_id, company_pos),
        _hsn_section(db, filed_sales, credit_notes, invoices_by_id, to_date),
    ))

    invalid_set = {e.invoice_number for e in errors if e.severity == "error"} & seen_numbers.keys()
    return Gstr1ValidationResult(
        status="invalid" if any(e.severity == "error" for e in errors) else "valid",
        errors=errors,
        total_invoices=len(invoices),
        valid_invoices=len(invoices) - len(invalid_set),
        invalid_invoices=len(invalid_set),
    )


@router.get("/tax-ledger/gstr1/summary", response_model=Gstr1Summary)
def gstr1_summary(
    from_date: date = Query(...),
    to_date: date = Query(...),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """GSTR-1 filing summary."""
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    invoices = _gstr1_invoice_query(db, from_date, to_date, company_id)
    company_gstin = active_company.gst if active_company else None
    company_pos = _derive_place_of_supply(company_gstin)

    b2b = Gstr1CategorySummary()
    b2cl = Gstr1CategorySummary()
    b2cs = Gstr1CategorySummary()
    nil_rated = Gstr1CategorySummary()
    exempt = Gstr1CategorySummary()

    issued_credit_notes = _gstr1_credit_notes(db, from_date, to_date, company_id, include_expired=True)
    invoices_by_id = _note_invoices(db, issued_credit_notes, company_id)
    credit_notes = [cn for cn in issued_credit_notes if not _note_deadline_warnings(cn, invoices_by_id)]

    cn_summary = Gstr1CategorySummary()
    # Kept so the response shape stays stable; no document here raises a
    # liability, so the debit note bucket always stays empty.
    dn_summary = Gstr1CategorySummary()

    for inv in invoices:
        taxable = float(inv.taxable_amount or 0)
        cgst = float(inv.cgst_amount or 0)
        sgst = float(inv.sgst_amount or 0)
        igst = float(inv.igst_amount or 0)

        if inv.voucher_type != "sales" or _is_zero_value_invoice(inv):
            continue

        section = gstr1_section(inv, company_pos)
        if section == "B2B":
            b2b.invoice_count += 1
            b2b.taxable_value += taxable
            b2b.cgst += cgst
            b2b.sgst += sgst
            b2b.igst += igst
            b2b.total_tax += cgst + sgst + igst
        elif section == "B2CL":
            b2cl.invoice_count += 1
            b2cl.taxable_value += taxable
            b2cl.cgst += cgst
            b2cl.sgst += sgst
            b2cl.igst += igst
            b2cl.total_tax += cgst + sgst + igst
        elif taxable > 0:
            if cgst + sgst + igst == 0:
                nil_rated.invoice_count += 1
                nil_rated.taxable_value += taxable
            else:
                b2cs.invoice_count += 1
                b2cs.taxable_value += taxable
                b2cs.cgst += cgst
                b2cs.sgst += sgst
                b2cs.igst += igst
                b2cs.total_tax += cgst + sgst + igst

    for cn in credit_notes:
        cn_taxable = float(cn.taxable_amount or 0)
        cn_cgst = float(cn.cgst_amount or 0)
        cn_sgst = float(cn.sgst_amount or 0)
        cn_igst = float(cn.igst_amount or 0)
        # Discount and adjustment notes are credit notes too — every one of them
        # lowers the liability, so they all belong in the credit note bucket.
        cn_summary.invoice_count += 1
        cn_summary.taxable_value += cn_taxable
        cn_summary.cgst += cn_cgst
        cn_summary.sgst += cn_sgst
        cn_summary.igst += cn_igst
        cn_summary.total_tax += cn_cgst + cn_sgst + cn_igst

    # Use the exported Table 12 rows so units, rates and buyer categories agree.
    filed_sales = _filed_sales(invoices)
    hsn_section = _hsn_section(db, filed_sales, credit_notes, invoices_by_id, to_date)
    hsn_items: list[Gstr1HsnSummaryItem] = []
    for section, rows in hsn_section.items():
        category = {"hsn_b2b": "B2B", "hsn_b2c": "B2C", "data": None}[section]
        for row in rows:
            hsn_items.append(Gstr1HsnSummaryItem(
                hsn_code=row["hsn_sc"],
                description=row["desc"],
                uqc=row["uqc"],
                gst_rate=row["rt"],
                category=category,
                quantity=row["qty"],
                taxable_value=row["txval"],
                cgst=row["camt"],
                sgst=row["samt"],
                igst=row["iamt"],
                total_tax=_round_amount(row["camt"] + row["samt"] + row["iamt"]),
            ))

    total_sales = sum(1 for inv in invoices if inv.voucher_type == "sales")
    zero_rate_invoices, zero_rate_value = _zero_rate_sales(filed_sales)
    doc_summary = Gstr1DocSummary(
        total_invoices=total_sales,
        total_credit_notes=len(issued_credit_notes),
        total_debit_notes=0,
        cancelled_invoices=len(_table13_cancelled(_gstr1_cancelled_numbers(db, from_date, to_date, company_id))),
        cancelled_credit_notes=len(
            _table13_cancelled(_gstr1_cancelled_credit_note_numbers(db, from_date, to_date, company_id))
        ),
    )

    return Gstr1Summary(
        from_date=from_date,
        to_date=to_date,
        gstin=company_gstin,
        b2b=b2b,
        b2cl=b2cl,
        b2cs=b2cs,
        credit_notes=cn_summary,
        debit_notes=dn_summary,
        nil_rated=nil_rated,
        exempt=exempt,
        zero_rate_invoices=zero_rate_invoices,
        zero_rate_value=zero_rate_value,
        hsn_summary=hsn_items,
        doc_summary=doc_summary,
    )


@router.get("/tax-ledger/gstr1/export-json")
def gstr1_export_json(
    from_date: date = Query(...),
    to_date: date = Query(...),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Export GSTR-1 data in GSTN-compatible JSON format."""
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    period_error = _gstr1_period_error(from_date, to_date)
    if period_error:
        raise HTTPException(status_code=400, detail=period_error)

    invoices = _gstr1_invoice_query(db, from_date, to_date, company_id)
    credit_notes = _gstr1_credit_notes(db, from_date, to_date, company_id, include_expired=True)
    company_gstin = (active_company.gst or "").strip().upper() if active_company else ""

    # Validate before export
    invoices_by_id = _note_invoices(db, credit_notes, company_id)
    validation_errors = _validate_gstr1_export(db, company_gstin, invoices, credit_notes, invoices_by_id)
    if validation_errors:
        raise HTTPException(
            status_code=400,
            detail="GSTR-1 validation failed: " + "; ".join(validation_errors),
        )

    issued_credit_notes = credit_notes
    credit_notes = [cn for cn in credit_notes if not _note_deadline_warnings(cn, invoices_by_id)]
    company_pos = _derive_place_of_supply(company_gstin)
    # Filing period is MMYYYY per the GSTN schema. A quarterly return is filed
    # for the last month of its quarter.
    fp = f"{to_date.month:02d}{to_date.year}"

    def _igst_only(itms: list[dict]) -> list[dict]:
        """Item rows for a table that is interstate by definition."""
        return [
            {
                "num": itm["num"],
                "itm_det": {k: v for k, v in itm["itm_det"].items() if k not in ("camt", "samt")},
            }
            for itm in itms
        ]

    def _nested_items(records) -> list[dict]:
        """Build the nested itm_det item list used by B2B/B2CL/CDNR sections.

        Items with the same GST rate are consolidated into a single entry
        per GST portal validation rules (error RET191117).
        """
        by_rate: dict[float, dict] = {}
        for item in records:
            rate = float(item.gst_rate or 0)
            if rate not in by_rate:
                by_rate[rate] = {
                    "rt": rate,
                    "txval": 0.0,
                    "iamt": 0.0,
                    "camt": 0.0,
                    "samt": 0.0,
                    "csamt": 0.0,
                }
            by_rate[rate]["txval"] += float(item.taxable_amount or 0)
            by_rate[rate]["iamt"] += float(item.igst_amount or 0)
            by_rate[rate]["camt"] += float(item.cgst_amount or 0)
            by_rate[rate]["samt"] += float(item.sgst_amount or 0)

        itms: list[dict] = []
        for i, rate in enumerate(sorted(by_rate.keys()), start=1):
            det = by_rate[rate]
            itms.append({
                "num": i,
                "itm_det": {
                    "rt": det["rt"],
                    "txval": round(det["txval"], 2),
                    "iamt": round(det["iamt"], 2),
                    "camt": round(det["camt"], 2),
                    "samt": round(det["samt"], 2),
                    "csamt": round(det["csamt"], 2),
                },
            })
        return itms

    # A zero-value invoice reaches Table 13 and no other table.
    filed_sales = _filed_sales(invoices)

    def _gstr1_doc_val(total: float, itms: list[dict]) -> float:
        # GSTN advisory (Jan 2026): invoice/note `val` must never be less than sum(txval + tax)
        tax_sum = sum(
            det["itm_det"].get("txval", 0)
            + det["itm_det"].get("iamt", 0)
            + det["itm_det"].get("camt", 0)
            + det["itm_det"].get("samt", 0)
            + det["itm_det"].get("csamt", 0)
            for det in itms
        )
        return round(max(float(total or 0), tax_sum), 2)

    # B2B (Table 4): grouped by customer GSTIN.
    b2b_by_ctin: dict[str, list[dict]] = {}
    for inv in filed_sales:
        if gstr1_section(inv, company_pos) != "B2B":
            continue
        ctin = inv.ledger_gst.strip().upper()
        itms = _nested_items(inv.items)
        b2b_by_ctin.setdefault(ctin, []).append({
            "inum": inv.invoice_number or f"INV-{inv.id}",
            "idt": inv.invoice_date.strftime("%d-%m-%Y") if inv.invoice_date else "",
            "val": _gstr1_doc_val(float(inv.total_amount or 0), itms),
            "pos": invoice_filing_pos(inv, company_pos),
            "rchrg": "N",
            "inv_typ": "R",
            "itms": itms,
        })
    b2b_section = [{"ctin": ctin, "inv": invs} for ctin, invs in b2b_by_ctin.items()]

    # B2CL (Table 5): large interstate invoices to unregistered buyers, by POS.
    # Interstate means IGST only, so the file has no CGST/SGST here.
    b2cl_by_pos: dict[str, list[dict]] = {}
    for inv in filed_sales:
        if gstr1_section(inv, company_pos) != "B2CL":
            continue
        itms = _igst_only(_nested_items(inv.items))
        b2cl_by_pos.setdefault(invoice_filing_pos(inv, company_pos), []).append({
            "inum": inv.invoice_number or f"INV-{inv.id}",
            "idt": inv.invoice_date.strftime("%d-%m-%Y") if inv.invoice_date else "",
            "val": _gstr1_doc_val(float(inv.total_amount or 0), itms),
            "itms": itms,
        })
    b2cl_section = [{"pos": pos, "inv": invs} for pos, invs in b2cl_by_pos.items()]

    # Credit notes — registered (CDNR, Table 9B), unregistered with a B2CL invoice
    # (CDNUR), and the rest, which reduce their B2CS row.
    cdnr_by_ctin: dict[str, list[dict]] = {}
    cdnur_section: list[dict] = []
    for cn in credit_notes:
        items = cn.items or []
        # Every credit note reduces the supplier's liability, whatever the reason
        # was — return, discount or adjustment — so Table 9B always reports "C".
        # Nothing in this system issues a debit note ("D"), which would instead
        # raise the liability.
        ntty = "C"
        section, ctin, pos = _note_section(cn, invoices_by_id, company_pos)
        nt_num = cn.credit_note_number or f"CN-{cn.id}"
        nt_dt = cn.credit_note_date.strftime("%d-%m-%Y") if cn.credit_note_date else ""
        val = round(float(cn.total_amount or 0), 2)

        # Netted into its row by _b2cs_rows, or nothing to credit at all.
        if section == "B2CS" or _is_zero_value_note(cn):
            continue
        if not float(cn.total_amount or 0):  # Like a zero-value invoice: Table 13 only.
            continue

        # Consolidate items by GST rate to avoid RET191117.
        cn_by_rate: dict[float, dict] = {}
        for item in items:
            rate = float(item.gst_rate or 0)
            if rate not in cn_by_rate:
                cn_by_rate[rate] = {"rt": rate, "txval": 0.0, "iamt": 0.0, "camt": 0.0, "samt": 0.0}
            iamt, camt, samt = _note_item_heads(cn, item)
            cn_by_rate[rate]["txval"] += float(item.taxable_amount or 0)
            cn_by_rate[rate]["iamt"] += iamt
            cn_by_rate[rate]["camt"] += camt
            cn_by_rate[rate]["samt"] += samt

        itms: list[dict] = []
        for i, rate in enumerate(sorted(cn_by_rate.keys()), start=1):
            det = cn_by_rate[rate]
            itms.append({
                "num": i,
                "itm_det": {
                    "rt": det["rt"],
                    "txval": round(det["txval"], 2),
                    "iamt": round(det["iamt"], 2),
                    "camt": round(det["camt"], 2),
                    "samt": round(det["samt"], 2),
                    "csamt": 0.0,
                },
            })
        if section == "CDNR":
            cdnr_by_ctin.setdefault(ctin, []).append({
                "nt_num": nt_num,
                "nt_dt": nt_dt,
                "ntty": ntty,
                "pos": pos,
                "rchrg": "N",
                "inv_typ": "R",
                "val": val,
                "itms": itms,
            })
        else:
            cdnur_section.append({
                "typ": "B2CL",
                "nt_num": nt_num,
                "nt_dt": nt_dt,
                "ntty": ntty,
                "pos": pos,
                "val": val,
                "itms": _igst_only(itms),
            })
    cdnr_section = [{"ctin": ctin, "nt": nts} for ctin, nts in cdnr_by_ctin.items()]

    # B2CS (Table 7) and the HSN summary (Table 12), both net of credit notes.
    b2cs_section = _b2cs_rows(filed_sales, credit_notes, invoices_by_id, company_pos)
    hsn_section = _hsn_section(db, filed_sales, credit_notes, invoices_by_id, to_date)

    # Documents issued (Table 13): nature-of-document code + issued range.
    doc_det: list[dict] = []
    # Table 13 reports the invoice document series, irrespective of whether the
    # recipient is registered. Splitting one sales series into B2B and B2C
    # subsets creates overlapping ranges and incorrect document counts whenever
    # the two kinds of invoice are interleaved.
    inv_numbers = [
        inv.invoice_number or f"INV-{inv.id}"
        for inv in invoices
        if inv.voucher_type == "sales"
    ]
    # A cancelled invoice keeps its number, so it still counts as issued; only
    # net_issue leaves it out.
    cancelled_numbers = _table13_cancelled(_gstr1_cancelled_numbers(db, from_date, to_date, company_id))
    inv_ranges = _doc_ranges(inv_numbers + cancelled_numbers, frozenset(cancelled_numbers))
    if inv_ranges:  # 1 = Invoices for outward supply
        doc_det.append({"doc_num": 1, "docs": inv_ranges})
    # One credit note series covers every reason, so it is reported whole under
    # nature 5. Splitting it by credit_note_type reported part of the series as
    # a debit note series that was never issued. `credit_notes` is already
    # filtered to outward, so notes received from suppliers — which number out
    # of their own DN series — never reach this range. Like a cancelled invoice,
    # a cancelled note keeps its number and counts as issued (#800).
    cancelled_note_numbers = _table13_cancelled(
        _gstr1_cancelled_credit_note_numbers(db, from_date, to_date, company_id)
    )
    cn_ranges = _doc_ranges(
        [cn.credit_note_number or f"CN-{cn.id}" for cn in issued_credit_notes] + cancelled_note_numbers,
        frozenset(cancelled_note_numbers),
    )
    if cn_ranges:  # 5 = Credit Note
        doc_det.append({"doc_num": 5, "docs": cn_ranges})

    result: dict = _strip_empty({
        "gstin": company_gstin,
        "fp": fp,
        "b2b": b2b_section,
        "b2cl": b2cl_section,
        "b2cs": b2cs_section,
        "cdnr": cdnr_section,
        "cdnur": cdnur_section,
        "hsn": hsn_section,
        "doc_issue": {"doc_det": doc_det},
    })

    import json as _json
    json_bytes = _json.dumps(result, indent=2, default=str).encode("utf-8")
    filename = f"gstr1_{from_date}_{to_date}.json"

    from fastapi.responses import Response
    return Response(
        content=json_bytes,
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/tax-ledger/gstr1/export-csv")
def gstr1_export_csv(
    from_date: date = Query(...),
    to_date: date = Query(...),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Export GSTR-1 data as CSV for review and reconciliation."""
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    invoices = _gstr1_invoice_query(db, from_date, to_date, company_id)
    company_gstin = (active_company.gst or "").strip().upper() if active_company else ""

    # Validate company GSTIN
    if not company_gstin:
        raise HTTPException(
            status_code=400,
            detail="Company GSTIN is required to generate GSTR-1 CSV. Please set your company GSTIN in Settings.",
        )

    company_pos = _derive_place_of_supply(company_gstin)

    csv_buffer = StringIO(newline="")
    writer = csv.writer(csv_buffer)
    writer.writerow([
        "Section", "Date", "Invoice Number", "Party Name", "GSTIN (Customer)",
        "HSN/SAC", "Taxable Value", "CGST", "SGST", "IGST",
        "Total Invoice Value", "Place of Supply",
    ])

    for inv in invoices:
        if inv.voucher_type != "sales":
            continue
        gstin = inv.ledger_gst.strip().upper() if inv.ledger_gst else ""
        section = gstr1_section(inv, company_pos)
        pos = invoice_filing_pos(inv, company_pos)

        hsns = _joined_hsns(item.hsn_sac for item in inv.items)
        writer.writerow([
            "Table 13 only (zero value)" if _is_zero_value_invoice(inv) else section,
            inv.invoice_date.date().isoformat() if inv.invoice_date else "",
            inv.invoice_number or f"INV-{inv.id}",
            inv.ledger_name or "",
            gstin,
            hsns,
            f"{float(inv.taxable_amount or 0):.2f}",
            f"{float(inv.cgst_amount or 0):.2f}",
            f"{float(inv.sgst_amount or 0):.2f}",
            f"{float(inv.igst_amount or 0):.2f}",
            f"{float(inv.total_amount or 0):.2f}",
            pos,
        ])

    # Notes are negative, so a column adds up to what the return files.
    credit_notes = _gstr1_credit_notes(db, from_date, to_date, company_id)
    invoices_by_id = _note_invoices(db, credit_notes, company_id)
    for cn in credit_notes:
        section, ctin, pos = _note_section(cn, invoices_by_id, company_pos)
        original = next((invoices_by_id[i.invoice_id] for i in cn.items if i.invoice_id in invoices_by_id), None)
        writer.writerow([
            "B2CS (credit note)" if section == "B2CS" else section,
            cn.credit_note_date.date().isoformat() if cn.credit_note_date else "",
            cn.credit_note_number or f"CN-{cn.id}",
            (original.ledger_name if original else "") or "",
            ctin,
            _joined_hsns(_note_item_hsn(item) for item in cn.items),
            f"{_round_amount(-float(cn.taxable_amount or 0)):.2f}",
            f"{_round_amount(-float(cn.cgst_amount or 0)):.2f}",
            f"{_round_amount(-float(cn.sgst_amount or 0)):.2f}",
            f"{_round_amount(-float(cn.igst_amount or 0)):.2f}",
            f"{_round_amount(-float(cn.total_amount or 0)):.2f}",
            pos,
        ])

    csv_bytes = csv_buffer.getvalue().encode("utf-8-sig")
    filename = f"gstr1_{from_date}_{to_date}.csv"

    return StreamingResponse(
        BytesIO(csv_bytes),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/tax-ledger/gstr1/export-pdf")
def gstr1_export_pdf(
    from_date: date = Query(...),
    to_date: date = Query(...),
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Export GSTR-1 summary as PDF."""
    company_id = getattr(active_company, "id", None)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    # Reuse summary logic inline
    company = active_company if company_id is not None else legacy_default_company(db)
    currency = company.currency_code if company and company.currency_code else "INR"
    resolved_paper = resolve_paper(paper, company, report=True)

    invoices = _gstr1_invoice_query(db, from_date, to_date, company_id)
    company_pos = _derive_place_of_supply(company.gst if company else None)
    sales = _filed_sales(invoices)

    def _invoice_tax(inv: Invoice) -> float:
        return float(inv.cgst_amount or 0) + float(inv.sgst_amount or 0) + float(inv.igst_amount or 0)

    b2b_invoices = [inv for inv in sales if gstr1_section(inv, company_pos) == "B2B"]
    b2cl_invoices = [inv for inv in sales if gstr1_section(inv, company_pos) == "B2CL"]
    b2cs_all = [inv for inv in sales if gstr1_section(inv, company_pos) == "B2CS"]
    b2cs_invoices = [inv for inv in b2cs_all if _invoice_tax(inv) > 0]
    nil_rated_count = len(b2cs_all) - len(b2cs_invoices)
    credit_notes = _gstr1_credit_notes(db, from_date, to_date, company_id)

    a5_style = f"<style>{_A5_PLAIN_REPORT_CSS}{_A5_GSTR1_CSS}</style>" if resolved_paper == "a5" else ""
    html = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>
    {page_css(resolved_paper) if resolved_paper == "a5" else ""}
    body {{ font-family: Arial, sans-serif; font-size: 11px; margin: 24px; }}
    h1 {{ font-size: 18px; margin-bottom: 4px; }}
    h2 {{ font-size: 14px; margin-top: 20px; }}
    .meta {{ color: #555; margin-bottom: 16px; }}
    table {{ border-collapse: collapse; width: 100%; margin-bottom: 16px; }}
    th, td {{ border: 1px solid #ccc; padding: 5px 8px; font-size: 10px; }}
    th {{ background: #f5f5f5; text-align: left; }}
    .right {{ text-align: right; }}
</style>
{a5_style}</head><body>
<h1>GSTR-1 Filing Report</h1>
<p class="meta">
    {_e(company.name if company else '')} &mdash;
    {from_date} to {to_date}
</p>
<h2>Filing Summary</h2>
<table>
    <thead><tr>
        <th>Category</th><th>Invoices</th><th>Taxable Value</th>
        <th>CGST</th><th>SGST</th><th>IGST</th><th>Total Tax</th>
    </tr></thead>
    <tbody>
        <tr><td class="category">B2B (with GSTIN)</td><td>{len(b2b_invoices)}</td>
            <td class="right">₹{sum(float(inv.taxable_amount or 0) for inv in b2b_invoices):,.2f}</td>
            <td class="right">₹{sum(float(inv.cgst_amount or 0) for inv in b2b_invoices):,.2f}</td>
            <td class="right">₹{sum(float(inv.sgst_amount or 0) for inv in b2b_invoices):,.2f}</td>
            <td class="right">₹{sum(float(inv.igst_amount or 0) for inv in b2b_invoices):,.2f}</td>
            <td class="right">₹{sum(_invoice_tax(inv) for inv in b2b_invoices):,.2f}</td>
        </tr>
        <tr><td class="category">B2CL (large interstate, no GSTIN)</td><td>{len(b2cl_invoices)}</td>
            <td class="right">₹{sum(float(inv.taxable_amount or 0) for inv in b2cl_invoices):,.2f}</td>
            <td colspan="4" class="right">-</td>
        </tr>
        <tr><td class="category">B2CS (other sales, no GSTIN, before credit notes)</td><td>{len(b2cs_invoices)}</td>
            <td class="right">₹{sum(float(inv.taxable_amount or 0) for inv in b2cs_invoices):,.2f}</td>
            <td colspan="4" class="right">-</td>
        </tr>
        <tr><td class="category">B2C sales with no tax (filed in B2CS at rate 0)</td><td>{nil_rated_count}</td>
            <td colspan="5" class="right">-</td>
        </tr>
        <tr><td class="category">Credit notes</td><td>{len(credit_notes)}</td>
            <td class="right">₹{sum(float(cn.taxable_amount or 0) for cn in credit_notes):,.2f}</td>
            <td colspan="4" class="right">-</td>
        </tr>
    </tbody>
</table>
<p style="font-size: 9px; color: #888;">Generated on {datetime.now().strftime('%Y-%m-%d %H:%M')}</p>
</body></html>"""

    pdf_bytes = render_pdf(html, resolved_paper)
    buf = BytesIO(pdf_bytes)
    filename = f"gstr1_{from_date}_{to_date}.pdf"

    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )




@router.post("/{ledger_id}/statement/send-whatsapp", include_in_schema=False)
def send_ledger_statement_whatsapp(
    ledger_id: int,
    from_date: date = Query(...),
    to_date: date = Query(...),
    payload: dict | None = None,
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    from src.services.whatsapp_sender import send_document_whatsapp

    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")
    ledger = get_shared_ledger(db, active_company.id, ledger_id)
    if not ledger:
        raise HTTPException(status_code=404, detail=f"Ledger {ledger_id} not found")
    buf = render_statement_pdf(
        db, active_company.id, ledger_id, from_date, to_date,
        paper=resolve_paper(paper, active_company, report=True),
    )
    filename = _statement_filename(ledger, from_date, to_date, "pdf")
    return send_document_whatsapp(
        db,
        active_company,
        ledger_id=ledger_id,
        explicit_phone=(payload or {}).get("phone"),
        custom_message=(payload or {}).get("message"),
        default_caption=f"Hello {ledger.name}, please find attached your Account Statement ({from_date} to {to_date}) from {active_company.name}.",
        pdf_bytes=buf.getvalue(),
        filename=filename,
    )
