"""Quotations and proforma invoices. Same permissions as invoices: any company member.

Analytics are tracked after each commit, outside the try block, for the reason
explained in ``invoices.py``: a request that has committed must not be reported as
a failure because the analytics host was unreachable.
"""

import logging
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import and_, case, func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from src.api.deps import get_tenant_db, get_active_company, get_current_user
from src.api.pagination import MAX_PAGE
from src.api.routes.invoices import build_invoice_out, track_invoice_created
from src.api.search import contains_pattern
from src.core.analytics import distinct_id_for, track
from src.core.http_headers import content_disposition
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.payment import Payment
from src.models.product import Product
from src.models.quotation import (
    EXPIRABLE_STATUSES,
    STATUS_EXPIRED,
    Quotation,
)
from src.models.user import User
from src.schemas.invoice import InvoiceOut
from src.schemas.quotation import (
    DocumentType,
    LinkedInvoiceOut,
    PaginatedQuotationOut,
    QuotationConversionDraft,
    QuotationConvert,
    QuotationCreate,
    QuotationItemCreate,
    QuotationOut,
    QuotationStatusUpdate,
    QuotationUpdate,
    StatusFilter,
)
from src.services.company_access import company_scope
from src.services.gst_tax_service import india_today
from src.services.quotation import (
    already_converted_error,
    build_conversion_draft,
    cancel_quotation,
    convert_quotation,
    create_quotation,
    display_status,
    duplicate_quotation,
    get_quotation,
    linked_invoices,
    require_quotation,
    set_quotation_status,
    update_quotation,
)
from src.services.pdf_paper import Paper, resolve_paper
from src.services.share_documents import render_quotation_pdf

logger = logging.getLogger(__name__)

router = APIRouter()


def _to_out_many(db: Session, quotations: list[Quotation], company_id: int) -> list[QuotationOut]:
    product_ids = {item.product_id for quotation in quotations for item in quotation.items}
    names = {}
    if product_ids:
        names = {
            product.id: product.name
            for product in db.query(Product).filter(
                Product.id.in_(product_ids),
                company_scope(Product.company_id, company_id),
            )
        }
    quotation_ids = [quotation.id for quotation in quotations]
    invoices = linked_invoices(db, quotation_ids)
    advances: dict[int, float] = {}
    if quotation_ids:
        adv_rows = (
            db.query(Payment.proforma_quotation_id, func.coalesce(func.sum(Payment.amount), 0))
            .filter(
                Payment.proforma_quotation_id.in_(quotation_ids),
                Payment.status == "active",
                Payment.voucher_type == "receipt",
            )
            .group_by(Payment.proforma_quotation_id)
            .all()
        )
        advances = {qid: float(total or 0) for qid, total in adv_rows if qid is not None}
    today = india_today()

    results = []
    for quotation in quotations:
        result = QuotationOut.model_validate(quotation)
        result.is_expired = quotation.is_expired_on(today)
        result.display_status = display_status(quotation, today)
        result.advance_received = advances.get(quotation.id, 0.0)
        for item in result.items:
            item.product_name = names.get(item.product_id)
        history = invoices.get(quotation.id, [])
        result.invoices = [
            LinkedInvoiceOut(id=invoice.id, invoice_number=invoice.invoice_number, status=invoice.status)
            for invoice in history
        ]
        live = next((invoice for invoice in history if invoice.status == "active"), None)
        if live is not None:
            result.converted_invoice_id = live.id
            result.converted_invoice_number = live.invoice_number
        results.append(result)
    return results


def _to_out(db: Session, quotation: Quotation, company_id: int) -> QuotationOut:
    return _to_out_many(db, [quotation], company_id)[0]


def _write(db: Session, work, *, failure: str):
    """Run ``work`` and commit it, rolling back on any failure."""
    try:
        result = work()
        db.commit()
        return result
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        logger.exception(failure)
        db.rollback()
        raise HTTPException(status_code=500, detail=failure)


@router.post("", response_model=QuotationOut, include_in_schema=False)
@router.post("/", response_model=QuotationOut)
def create(
    payload: QuotationCreate,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    quotation = _write(
        db,
        lambda: create_quotation(db, payload, created_by=current_user.id, company=active_company),
        failure="Failed to create quotation",
    )
    db.refresh(quotation)
    track(
        "quotation_created",
        distinct_id_for(current_user),
        {
            "quotation_id": quotation.id,
            "document_type": quotation.document_type,
            "line_item_count": len(payload.items),
            "total_amount": float(quotation.total_amount or 0),
            "has_valid_until": quotation.valid_until is not None,
            "validity_days": (
                (quotation.valid_until - quotation.quotation_date).days if quotation.valid_until else None
            ),
        },
    )
    return _to_out(db, quotation, active_company.id)


@router.get("", response_model=PaginatedQuotationOut, include_in_schema=False)
@router.get("/", response_model=PaginatedQuotationOut)
def list_quotations(
    page: int = Query(1, ge=1, le=MAX_PAGE),
    page_size: int = Query(20, ge=1, le=500),
    search: str = Query(""),
    status: StatusFilter | None = Query(None),
    document_type: DocumentType | None = Query(None),
    ledger_id: int | None = Query(None),
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    query = db.query(Quotation).filter(Quotation.company_id == active_company.id)
    if document_type is not None:
        query = query.filter(Quotation.document_type == document_type)
    if ledger_id is not None:
        query = query.filter(Quotation.ledger_id == ledger_id)
    if date_from is not None:
        query = query.filter(Quotation.quotation_date >= date_from)
    if date_to is not None:
        query = query.filter(Quotation.quotation_date <= date_to)
    if search.strip():
        term = contains_pattern(search)
        query = query.filter(or_(Quotation.quotation_number.ilike(term, escape="\\"), Quotation.ledger_name.ilike(term, escape="\\")))

    today = india_today()
    expired = and_(
        Quotation.valid_until.isnot(None),
        Quotation.valid_until < today,
        Quotation.status.in_(EXPIRABLE_STATUSES),
    )
    shown_status = case((expired, STATUS_EXPIRED), else_=Quotation.status)
    status_counts = {
        row[0]: row[1]
        for row in query.with_entities(shown_status, func.count(Quotation.id)).group_by(shown_status).all()
    }

    # Filters on what the list shows: "open" means still open, not open and expired.
    if status is not None:
        query = query.filter(shown_status == status)

    total = query.count()
    rows = (
        query.options(selectinload(Quotation.items))
        .order_by(Quotation.quotation_date.desc(), Quotation.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return PaginatedQuotationOut(
        items=_to_out_many(db, rows, active_company.id),
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size if total > 0 else 1,
        status_counts=status_counts,
    )


@router.get("/{quotation_id}", response_model=QuotationOut)
def get_one(
    quotation_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    return _to_out(db, require_quotation(db, active_company.id, quotation_id), active_company.id)


@router.put("/{quotation_id}", response_model=QuotationOut)
def update(
    quotation_id: int,
    payload: QuotationUpdate,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    def work():
        quotation = require_quotation(db, active_company.id, quotation_id, lock=True)
        return update_quotation(db, quotation, payload, company=active_company)

    quotation = _write(db, work, failure="Failed to update quotation")
    db.refresh(quotation)
    track(
        "quotation_updated",
        distinct_id_for(current_user),
        {
            "quotation_id": quotation.id,
            "document_type": quotation.document_type,
            "line_item_count": len(payload.items),
            "total_amount": float(quotation.total_amount or 0),
        },
    )
    return _to_out(db, quotation, active_company.id)


@router.post("/{quotation_id}/status", response_model=QuotationOut)
def set_status(
    quotation_id: int,
    payload: QuotationStatusUpdate,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    def work():
        quotation = require_quotation(db, active_company.id, quotation_id, lock=True)
        return quotation, set_quotation_status(quotation, payload)

    quotation, previous = _write(db, work, failure="Failed to update quotation status")
    db.refresh(quotation)
    track(
        "quotation_status_changed",
        distinct_id_for(current_user),
        {
            "quotation_id": quotation.id,
            "document_type": quotation.document_type,
            "from_status": previous,
            "to_status": quotation.status,
        },
    )
    return _to_out(db, quotation, active_company.id)


@router.post("/{quotation_id}/to-proforma", response_model=QuotationOut)
def upgrade_to_proforma(
    quotation_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Create a Proforma Invoice directly from an open or accepted Quotation."""
    original = require_quotation(db, active_company.id, quotation_id)
    if original.document_type != "quotation":
        raise HTTPException(status_code=400, detail="Only a quotation can be upgraded to a proforma invoice")
    if original.status not in ("open", "accepted"):
        raise HTTPException(status_code=400, detail="Only open or accepted quotations can be upgraded to a proforma invoice")

    notes_parts = [original.reference_notes.strip() if original.reference_notes else "", f"From Quotation {original.quotation_number}"]
    ref_notes = " | ".join([p for p in notes_parts if p])
    payload = QuotationCreate(
        document_type="proforma",
        ledger_id=original.ledger_id,
        quotation_date=india_today(),
        valid_until=original.valid_until,
        reference_notes=ref_notes,
        tax_inclusive=bool(original.tax_inclusive),
        apply_round_off=bool(original.apply_round_off),
        discount_type=original.discount_type,
        discount_value=round(float(original.discount_value), 2) if original.discount_value is not None else None,
        discount_mode=original.discount_mode,
        tcs_section_id=original.tcs_section_id,
        tcs_rate=float(original.tcs_rate) if original.tcs_section_id and original.tcs_rate is not None else None,
        tcs_amount=round(float(original.tcs_amount), 2) if original.tcs_section_id and original.tcs_amount is not None else None,
        items=[
            QuotationItemCreate(
                product_id=item.product_id,
                quantity=round(float(item.quantity or 0), 3),
                unit_price=round(float(item.unit_price or 0), 2),
                description=item.description,
                discount_type=item.discount_type,
                discount_value=round(float(item.discount_value), 2) if item.discount_value is not None else None,
            )
            for item in original.items
        ],
    )
    kept_snapshot = (
        (original.shipping_address_label or "Shipping", original.shipping_address)
        if original.shipping_address
        else None
    )

    def work():
        return create_quotation(
            db,
            payload,
            created_by=current_user.id,
            company=active_company,
            kept_snapshot=kept_snapshot,
        )

    proforma = _write(db, work, failure="Failed to create proforma invoice from quotation")
    db.refresh(proforma)
    return _to_out(db, proforma, active_company.id)


@router.post("/{quotation_id}/cancel", response_model=QuotationOut)
def cancel(
    quotation_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    def work():
        quotation = require_quotation(db, active_company.id, quotation_id, lock=True)
        cancel_quotation(db, quotation)
        return quotation

    quotation = _write(db, work, failure="Failed to cancel quotation")
    db.refresh(quotation)
    track(
        "quotation_cancelled",
        distinct_id_for(current_user),
        {"quotation_id": quotation.id, "document_type": quotation.document_type},
    )
    return _to_out(db, quotation, active_company.id)


@router.post("/{quotation_id}/duplicate", response_model=QuotationOut)
def duplicate(
    quotation_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    original = require_quotation(db, active_company.id, quotation_id)
    quotation = _write(
        db,
        lambda: duplicate_quotation(db, original, created_by=current_user.id, company=active_company),
        failure="Failed to duplicate quotation",
    )
    db.refresh(quotation)
    track(
        "quotation_created",
        distinct_id_for(current_user),
        {
            "quotation_id": quotation.id,
            "document_type": quotation.document_type,
            "line_item_count": len(quotation.items),
            "total_amount": float(quotation.total_amount or 0),
            "has_valid_until": quotation.valid_until is not None,
            "validity_days": (
                (quotation.valid_until - quotation.quotation_date).days if quotation.valid_until else None
            ),
            "duplicated_from": quotation_id,
        },
    )
    return _to_out(db, quotation, active_company.id)


@router.get("/{quotation_id}/conversion-draft", response_model=QuotationConversionDraft)
def conversion_draft(
    quotation_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    quotation = require_quotation(db, active_company.id, quotation_id)
    return build_conversion_draft(db, quotation, company=active_company)


ONE_LIVE_INVOICE_INDEX = "ux_invoices_active_source_quotation"


def _violates_one_live_invoice_index(exc: IntegrityError) -> bool:
    """Whether the database refused a second live invoice for one quotation.

    Matched on the constraint the driver reports, never on str(exc): that also holds
    the INSERT's text, which names source_quotation_id whatever went wrong.
    """
    orig = exc.orig
    name = getattr(getattr(orig, "diag", None), "constraint_name", None)
    if name:
        return name == ONE_LIVE_INVOICE_INDEX
    # A driver that reports no constraint still puts it in its own message.
    return ONE_LIVE_INVOICE_INDEX in str(orig)


@router.post("/{quotation_id}/convert", response_model=InvoiceOut)
def convert(
    quotation_id: int,
    payload: QuotationConvert,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    try:
        quotation, invoice, warnings = convert_quotation(
            db,
            quotation_id,
            payload,
            created_by=current_user.id,
            company=active_company,
        )
        # Read before commit: expire_on_commit would make these look like fresh queries.
        # India's date, because the quotation was dated by it: the server's could make
        # days_since_quote -1 just after midnight there.
        today = india_today()
        was_expired = bool(quotation.valid_until and quotation.valid_until < today)
        quoted_total = float(quotation.total_amount or 0)
        quoted_rates = {item.product_id: float(item.gst_rate or 0) for item in quotation.items}
        days_since_quote = (today - quotation.quotation_date).days
        document_type = quotation.document_type
        db.commit()
        db.refresh(invoice)
        result = build_invoice_out(db, invoice, active_company, warnings)
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        # The partial unique index, reached by something the row lock did not catch.
        if not _violates_one_live_invoice_index(exc):
            logger.exception("Error converting quotation")
            raise HTTPException(status_code=500, detail="Failed to convert quotation")
        quotation = get_quotation(db, active_company.id, quotation_id)
        live = next(
            (row for row in linked_invoices(db, [quotation_id]).get(quotation_id, []) if row.status == "active"),
            None,
        )
        raise already_converted_error(quotation, live)
    except Exception:
        logger.exception("Error converting quotation")
        db.rollback()
        raise HTTPException(status_code=500, detail="Failed to convert quotation")

    track_invoice_created(current_user, invoice, payload, warnings, source="quotation")
    track(
        "quotation_converted",
        distinct_id_for(current_user),
        {
            "quotation_id": quotation_id,
            "invoice_id": invoice.id,
            "document_type": document_type,
            "days_since_quote": days_since_quote,
            "was_expired": was_expired,
            "total_changed": float(invoice.total_amount or 0) != quoted_total,
            "rate_changed": any(
                float(item.gst_rate or 0) != quoted_rates[item.product_id]
                for item in invoice.items
                if item.product_id in quoted_rates
            ),
        },
    )
    return result


@router.get("/{quotation_id}/pdf")
def download_pdf(
    quotation_id: int,
    paper: Paper | None = Query(None),
    template: str | None = Query(None),
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    # Rendered in src/services/share_documents so the owner's copy and the one a
    # customer downloads from a share link are the same document.
    quotation = require_quotation(db, active_company.id, quotation_id)
    resolved_paper = resolve_paper(paper, active_company)
    tpl = (template.strip() if template and template.strip() else None) or (getattr(active_company, "pdf_template", None) if active_company else None)
    if tpl in ("glytetech_innovations", "glytetech_blue", "custom"):
        from io import BytesIO
        from src.services.pdf_paper import render_pdf
        from src.services.pdf_templates.glytetech_template import build_glytetech_generic_doc_html

        raw_items = getattr(quotation, "items", None) or []
        prod_ids = {it.product_id for it in raw_items if getattr(it, "product_id", None)}
        products_by_id = (
            {
                p.id: p
                for p in db.query(Product).filter(
                    Product.id.in_(prod_ids),
                    company_scope(Product.company_id, active_company.id),
                )
            }
            if prod_ids
            else {}
        )
        q_tax_incl = bool(getattr(quotation, "tax_inclusive", False))
        q_items = []
        for it in raw_items:
            prod = products_by_id.get(getattr(it, "product_id", None))
            item_name = (prod.name if prod else None) or getattr(it, "description", None) or "Item"
            raw_desc = getattr(it, "description", None) or (getattr(prod, "description", None) if prod else None) or ""
            if raw_desc == item_name and not (prod and prod.name):
                raw_desc = ""
            item_hsn = getattr(it, "hsn_sac", None) or (prod.hsn_sac if prod else None) or "—"
            item_uom = (prod.unit if prod else None) or ""
            qty_val = float(getattr(it, "quantity", 1) or 1)
            taxable_val = float(getattr(it, "taxable_amount", 0) or 0)
            rate_val = float(getattr(it, "unit_price", 0) or 0)
            if q_tax_incl and taxable_val > 0:
                line_amt = round(taxable_val, 2)
                rate_val = round(line_amt / qty_val, 2) if qty_val > 0 else line_amt
            else:
                line_amt = float(getattr(it, "line_total", 0) or 0)
            q_items.append(
                {
                    "name": item_name,
                    "description": raw_desc,
                    "hsn": item_hsn,
                    "qty": qty_val,
                    "uom": item_uom,
                    "rate": rate_val,
                    "amount": line_amt,
                }
            )
        doc_title = (
            "PROFORMA INVOICE"
            if quotation.document_type == "proforma"
            else "ESTIMATE"
            if quotation.document_type == "estimate"
            else "QUOTATION"
        )
        html = build_glytetech_generic_doc_html(
            doc_title=doc_title,
            doc_number=quotation.quotation_number,
            doc_date=str(getattr(quotation, "quotation_date", "") or ""),
            party_name=getattr(quotation, "ledger_name", None) or (quotation.ledger.name if getattr(quotation, "ledger", None) else None) or "Customer",
            party_address=getattr(quotation, "ledger_address", None) or (quotation.ledger.address if getattr(quotation, "ledger", None) else None) or "",
            party_phone=getattr(quotation, "ledger_phone", None) or (quotation.ledger.phone_number if getattr(quotation, "ledger", None) else None) or "",
            party_gst=getattr(quotation, "ledger_gst", None) or (quotation.ledger.gst if getattr(quotation, "ledger", None) else None) or "",
            items=q_items,
            subtotal=float(getattr(quotation, "total_amount", 0) or 0) - float(getattr(quotation, "total_tax_amount", 0) or 0),
            tax_amount=float(getattr(quotation, "total_tax_amount", 0) or 0),
            total_amount=float(getattr(quotation, "total_amount", 0) or 0),
            notes=getattr(quotation, "reference_notes", None) or "",
            status_label=str(getattr(quotation, "status", "") or "").capitalize(),
            active_company=active_company,
            template_id=tpl,
            paper=resolved_paper,
        )
        pdf_buffer = BytesIO(render_pdf(html, resolved_paper))
    else:
        pdf_buffer = render_quotation_pdf(
            db, active_company.id, quotation_id, paper=resolved_paper, template=template
        )
    number = quotation.quotation_number.replace("/", "_")
    track(
        "quotation_pdf_downloaded",
        distinct_id_for(current_user),
        {"quotation_id": quotation.id, "document_type": quotation.document_type},
    )
    return StreamingResponse(
        pdf_buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": content_disposition("attachment", f"{quotation.document_type}_{number}.pdf")},
    )


@router.post("/{quotation_id}/send-whatsapp", include_in_schema=False)
async def send_quotation_whatsapp(
    quotation_id: int,
    payload: dict | None = None,
    paper: Paper | None = Query(None),
    template: str | None = Query(None),
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    from src.services.whatsapp_sender import read_pdf_response_bytes, send_document_whatsapp

    quotation = require_quotation(db, active_company.id, quotation_id)
    resp = download_pdf(
        quotation_id=quotation_id,
        paper=paper,
        template=template,
        db=db,
        current_user=current_user,
        active_company=active_company,
    )
    pdf_bytes = await read_pdf_response_bytes(resp)
    doc_label = "Proforma Invoice" if quotation.document_type == "proforma" else "Quotation"
    party = getattr(quotation, "ledger_name", None) or "Customer"
    number = quotation.quotation_number or f"#{quotation.id}"
    return send_document_whatsapp(
        db,
        active_company,
        ledger_id=quotation.ledger_id,
        explicit_phone=(payload or {}).get("phone"),
        custom_message=(payload or {}).get("message"),
        default_caption=f"Hello {party}, please find attached {doc_label} {number} for ₹{float(quotation.total_amount or 0):.2f} from {active_company.name}.",
        pdf_bytes=pdf_bytes,
        filename=f"{quotation.document_type}_{number.replace('/', '_')}.pdf",
    )
