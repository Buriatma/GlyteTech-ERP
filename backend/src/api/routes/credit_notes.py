import math
from datetime import date, datetime, time
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from src.api.deps import get_tenant_db, get_active_company, get_current_user
from src.api.pagination import MAX_PAGE
from src.api.search import contains_pattern
from src.core.analytics import distinct_id_for, track
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.credit_note import CreditNote, CreditNoteInvoiceRef
from src.models.user import User
from src.schemas.credit_note import CreditNoteCreate, CreditNoteOut, PaginatedCreditNoteOut
from src.services.credit_note import cancel_credit_note, create_credit_note
from src.services.pdf_paper import Paper, resolve_paper
from src.services.share_documents import credit_note_document_label, render_credit_note_pdf
from src.services.company_access import company_scope

router = APIRouter()


def _to_out(cn: CreditNote) -> CreditNoteOut:
    data = CreditNoteOut.model_validate(cn)
    data.invoice_ids = [ref.invoice_id for ref in cn.invoice_refs]
    return data


@router.post("", response_model=CreditNoteOut, status_code=201, include_in_schema=False)
@router.post("/", response_model=CreditNoteOut, status_code=201)
def create_credit_note_endpoint(
    payload: CreditNoteCreate,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    gst_warnings: list[str] = []
    cn = create_credit_note(payload, db, current_user.id, company_id=company_id, gst_warnings=gst_warnings)
    db.refresh(cn)
    result = _to_out(cn)
    result.gst_warnings = gst_warnings

    track(
        "credit_note_created",
        distinct_id_for(current_user),
        {
            "credit_note_id": cn.id,
            "credit_note_type": cn.credit_note_type,
            "direction": result.direction,
            "invoice_count": len(result.invoice_ids),
            "line_item_count": len(result.items),
            "total_amount": float(cn.total_amount or 0),
            "has_reason": bool(cn.reason and cn.reason.strip()),
        },
    )
    return result


@router.get("", response_model=PaginatedCreditNoteOut, include_in_schema=False)
@router.get("/", response_model=PaginatedCreditNoteOut)
def list_credit_notes(
    page: int = Query(1, ge=1, le=MAX_PAGE),
    page_size: int = Query(20, ge=1, le=500),
    ledger_id: Optional[int] = Query(None),
    invoice_id: Optional[int] = Query(None),
    status: Optional[str] = Query(None),
    direction: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    q = (
        db.query(CreditNote)
        .options(
            joinedload(CreditNote.invoice_refs),
            joinedload(CreditNote.items),
        )
    )
    if company_id is not None:
        q = q.filter(company_scope(CreditNote.company_id, company_id))

    if ledger_id is not None:
        q = q.filter(CreditNote.ledger_id == ledger_id)

    if invoice_id is not None:
        q = q.join(CreditNoteInvoiceRef, CreditNoteInvoiceRef.credit_note_id == CreditNote.id).filter(
            CreditNoteInvoiceRef.invoice_id == invoice_id
        )

    if status is not None:
        q = q.filter(CreditNote.status == status)

    if direction is not None:
        # Rows predating the column are all outward.
        if direction == "outward":
            q = q.filter(or_(CreditNote.direction == "outward", CreditNote.direction.is_(None)))
        else:
            q = q.filter(CreditNote.direction == direction)

    if search:
        term = contains_pattern(search)
        # A supplier's note is looked up by their number, not the one we gave it.
        q = q.filter(
            or_(
                CreditNote.credit_note_number.ilike(term, escape="\\"),
                CreditNote.supplier_credit_note_number.ilike(term, escape="\\"),
            )
        )

    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(status_code=400, detail="date_from must be before or equal to date_to")

    if date_from:
        q = q.filter(CreditNote.credit_note_date >= date_from)

    if date_to:
        # Whole-day semantics: credit_note_date is a timestamp, so the end of the
        # selected day is its last microsecond. Adding a day would overflow at date.max.
        q = q.filter(CreditNote.credit_note_date <= datetime.combine(date_to, time.max))

    total = q.count()
    total_pages = math.ceil(total / page_size) if total else 1
    cns = q.order_by(CreditNote.credit_note_date.desc(), CreditNote.id.desc()).offset((page - 1) * page_size).limit(page_size).all()

    return PaginatedCreditNoteOut(
        items=[_to_out(cn) for cn in cns],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


@router.get("/{cn_id}", response_model=CreditNoteOut)
def get_credit_note(
    cn_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    filters = [CreditNote.id == cn_id]
    if company_id is not None:
        filters.append(company_scope(CreditNote.company_id, company_id))
    cn = (
        db.query(CreditNote)
        .options(
            joinedload(CreditNote.invoice_refs),
            joinedload(CreditNote.items),
        )
        .filter(*filters)
        .first()
    )
    if not cn:
        raise HTTPException(status_code=404, detail="Credit note not found")
    return _to_out(cn)


@router.get("/{cn_id}/pdf")
def download_credit_note_pdf(
    cn_id: int,
    paper: Paper | None = Query(None),
    template: str | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    # Rendered in src/services/share_documents, like invoices and receipts, so the
    # owner's copy and the one a customer opens from a share link are the same
    # document. An inward note prints as our Debit Note, addressed to the supplier.
    company_id = active_company.id
    cn = (
        db.query(CreditNote)
        .filter(CreditNote.id == cn_id)
        .filter(company_scope(CreditNote.company_id, company_id))
        .first()
    )
    if not cn:
        raise HTTPException(status_code=404, detail="Credit note not found")

    tpl = (template.strip() if template and template.strip() else None) or (getattr(active_company, "pdf_template", None) if active_company else None)
    resolved_paper = resolve_paper(paper, active_company)
    if tpl in ("glytetech_innovations", "glytetech_blue", "custom"):
        from io import BytesIO
        from src.services.pdf_paper import render_pdf
        from src.services.pdf_templates.glytetech_template import build_glytetech_generic_doc_html

        raw_items = getattr(cn, "items", None) or []
        prod_ids = {it.product_id for it in raw_items if getattr(it, "product_id", None)}
        products_by_id = (
            {
                p.id: p
                for p in db.query(Product).filter(
                    Product.id.in_(prod_ids),
                    company_scope(Product.company_id, company_id),
                )
            }
            if prod_ids
            else {}
        )
        cn_items = []
        for it in raw_items:
            prod = products_by_id.get(getattr(it, "product_id", None))
            inv_item = getattr(it, "invoice_item", None)
            item_name = getattr(it, "product_name", None) or (prod.name if prod else None) or "Item"
            raw_desc = (
                getattr(it, "description", None)
                or (getattr(inv_item, "description", None) if inv_item else None)
                or (getattr(prod, "description", None) if prod else None)
                or ""
            )
            cn_items.append(
                {
                    "name": item_name,
                    "description": raw_desc,
                    "hsn": getattr(it, "hsn_sac", None) or (prod.hsn_sac if prod else None) or "—",
                    "qty": float(getattr(it, "quantity", 1) or 1),
                    "uom": (prod.unit if prod else None) or "",
                    "rate": float(getattr(it, "unit_price", 0) or 0),
                    "amount": float(getattr(it, "line_total", 0) or 0),
                }
            )
        html = build_glytetech_generic_doc_html(
            doc_title=credit_note_document_label(cn).upper(),
            doc_number=cn.credit_note_number,
            doc_date=str(getattr(cn, "credit_note_date", "") or ""),
            party_name=getattr(cn, "ledger_name", None) or (cn.ledger.name if getattr(cn, "ledger", None) else None) or "Party",
            party_address=(cn.ledger.address if getattr(cn, "ledger", None) else None) or "",
            party_phone=(cn.ledger.phone_number if getattr(cn, "ledger", None) else None) or "",
            party_gst=getattr(cn, "ledger_gst", None) or (cn.ledger.gst if getattr(cn, "ledger", None) else None) or "",
            items=cn_items,
            subtotal=float(getattr(cn, "total_amount", 0) or 0) - float(getattr(cn, "total_tax_amount", 0) or 0),
            tax_amount=float(getattr(cn, "total_tax_amount", 0) or 0),
            total_amount=float(getattr(cn, "total_amount", 0) or 0),
            notes=getattr(cn, "reason", None) or "",
            active_company=active_company,
            template_id=tpl,
            paper=resolved_paper,
        )
        buf = BytesIO(render_pdf(html, resolved_paper))
    else:
        buf = render_credit_note_pdf(db, company_id, cn_id, paper=resolved_paper, template=template)

    prefix = credit_note_document_label(cn).lower().replace(" ", "_")
    filename = f"{prefix}_{cn.credit_note_number.replace('/', '_')}.pdf"
    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


@router.post("/{cn_id}/cancel", response_model=CreditNoteOut)
def cancel_credit_note_endpoint(
    cn_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    return cancel_credit_note(cn_id, db, company_id=company_id)


@router.put("/{cn_id}", response_model=CreditNoteOut, include_in_schema=False)
def update_credit_note_endpoint(
    cn_id: int,
    payload: dict,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    from datetime import date as dt_date

    company_id = getattr(active_company, "id", None)
    q = db.query(CreditNote).filter(CreditNote.id == cn_id)
    if company_id is not None:
        q = q.filter(company_scope(CreditNote.company_id, company_id))
    cn = q.first()
    if not cn:
        raise HTTPException(status_code=404, detail="Credit note not found")
    if cn.status != "active":
        raise HTTPException(status_code=400, detail="Only active credit/debit notes can be edited")
    if "reason" in payload:
        cn.reason = (str(payload["reason"] or "").strip() or None)
    if "credit_note_date" in payload and payload["credit_note_date"]:
        cn.credit_note_date = dt_date.fromisoformat(str(payload["credit_note_date"])[:10])
    db.commit()
    db.refresh(cn)
    return _to_out(cn)


@router.delete("/{cn_id}", include_in_schema=False)
def delete_credit_note_endpoint(
    cn_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    q = db.query(CreditNote).filter(CreditNote.id == cn_id)
    if company_id is not None:
        q = q.filter(company_scope(CreditNote.company_id, company_id))
    cn = q.first()
    if not cn:
        raise HTTPException(status_code=404, detail="Credit note not found")
    if cn.status == "active":
        cancel_credit_note(cn_id, db, company_id=company_id, commit=False)
    db.delete(cn)
    db.commit()
    return {"deleted": True, "id": cn_id}


@router.post("/{cn_id}/send-whatsapp", include_in_schema=False)
async def send_credit_note_whatsapp(
    cn_id: int,
    payload: dict | None = None,
    paper: Paper | None = Query(None),
    template: str | None = Query(None),
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    from src.services.whatsapp_sender import read_pdf_response_bytes, send_document_whatsapp

    cn = (
        db.query(CreditNote)
        .filter(CreditNote.id == cn_id)
        .filter(company_scope(CreditNote.company_id, active_company.id))
        .first()
    )
    if not cn:
        raise HTTPException(status_code=404, detail="Credit note not found")
    resp = download_credit_note_pdf(
        cn_id=cn_id,
        paper=paper,
        template=template,
        db=db,
        _=current_user,
        active_company=active_company,
    )
    pdf_bytes = await read_pdf_response_bytes(resp)
    doc_label = credit_note_document_label(cn)
    number = cn.credit_note_number or f"#{cn.id}"
    party = (cn.ledger.name if getattr(cn, "ledger", None) else None) or "Party"
    return send_document_whatsapp(
        db,
        active_company,
        ledger_id=cn.ledger_id,
        explicit_phone=(payload or {}).get("phone"),
        custom_message=(payload or {}).get("message"),
        default_caption=f"Hello {party}, please find attached {doc_label} {number} for ₹{float(cn.total_amount or 0):.2f} from {active_company.name}.",
        pdf_bytes=pdf_bytes,
        filename=f"{doc_label.lower().replace(' ', '_')}_{number.replace('/', '_')}.pdf",
    )
