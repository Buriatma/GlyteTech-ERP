from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from src.api.deps import get_tenant_db, get_active_company, get_current_user, get_db
from src.models.company import CompanyProfile
from src.models.inventory import Inventory
from src.models.job_sheet import JobSheet
from src.models.product import Product
from src.models.user import User

router = APIRouter()

JobStatus = Literal["received", "diagnosing", "waiting_parts", "repaired", "delivered", "cancelled"]


class JobSheetItem(BaseModel):
    product_id: int | None = None
    name: str = Field(..., min_length=1, max_length=200)
    qty: float = Field(default=1, gt=0)
    rate: float = Field(default=0, ge=0)


class JobSheetIn(BaseModel):
    ledger_id: int | None = None
    customer_name: str = Field(..., min_length=1, max_length=160)
    customer_phone: str | None = Field(default=None, max_length=40)
    device_type: str = Field(default="Laptop", max_length=48)
    brand_model: str = Field(..., min_length=1, max_length=160)
    serial_number: str | None = Field(default=None, max_length=100)
    device_pin_password: str | None = Field(default=None, max_length=120)
    accessories: str | None = Field(default=None, max_length=240)
    reported_issue: str = Field(..., min_length=1)
    diagnosis_notes: str | None = None
    items: list[JobSheetItem] = Field(default_factory=list)
    estimated_cost: float = Field(default=0, ge=0)
    advance_paid: float = Field(default=0, ge=0)
    technician_name: str | None = Field(default=None, max_length=120)
    technician_commission: float = Field(default=0, ge=0)
    status: JobStatus = "received"
    promised_date: str | None = Field(default=None, max_length=32)


class JobSheetOut(BaseModel):
    id: int
    company_id: int
    ledger_id: int | None = None
    job_number: str
    customer_name: str
    customer_phone: str | None
    device_type: str
    brand_model: str
    serial_number: str | None
    device_pin_password: str | None = None
    accessories: str | None
    reported_issue: str
    diagnosis_notes: str | None
    items_json: list[JobSheetItem] = Field(default_factory=list)
    estimated_cost: float
    advance_paid: float
    technician_name: str | None = None
    technician_commission: float = 0
    status: str
    promised_date: str | None

    class Config:
        from_attributes = True


def _next_job_number(db: Session, company_id: int) -> str:
    count = db.query(JobSheet).filter(JobSheet.company_id == company_id).count()
    return f"JOB-{count + 1:04d}"


def _adjust_job_sheet_stock(
    db: Session,
    company_id: int,
    old_items: list[dict],
    new_items: list[dict],
) -> None:
    """Deduct newly added spare parts from Inventory (or restore removed ones)."""
    old_qty: dict[int, Decimal] = {}
    for it in old_items or []:
        pid = it.get("product_id")
        if pid:
            old_qty[int(pid)] = old_qty.get(int(pid), Decimal("0")) + Decimal(str(it.get("qty") or 0))

    new_qty: dict[int, Decimal] = {}
    for it in new_items or []:
        pid = it.get("product_id")
        if pid:
            new_qty[int(pid)] = new_qty.get(int(pid), Decimal("0")) + Decimal(str(it.get("qty") or 0))

    for pid in set(old_qty) | set(new_qty):
        delta = new_qty.get(pid, Decimal("0")) - old_qty.get(pid, Decimal("0"))
        if delta == 0:
            continue
        prod = db.query(Product).filter(Product.id == pid, Product.company_id == company_id).first()
        if not prod or not getattr(prod, "maintain_inventory", False):
            continue
        inv = db.query(Inventory).filter(Inventory.product_id == pid).first()
        if inv:
            inv.quantity = max(Decimal("0"), Decimal(str(inv.quantity or 0)) - delta)


@router.get("/", response_model=list[JobSheetOut])
def list_job_sheets(
    status: str | None = Query(default=None),
    search: str | None = Query(default=None),
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    query = db.query(JobSheet).filter(JobSheet.company_id == company.id)
    if status and status != "all":
        query = query.filter(JobSheet.status == status)
    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                JobSheet.job_number.ilike(term),
                JobSheet.customer_name.ilike(term),
                JobSheet.customer_phone.ilike(term),
                JobSheet.brand_model.ilike(term),
                JobSheet.serial_number.ilike(term),
            )
        )
    return query.order_by(JobSheet.id.desc()).all()


@router.post("/", response_model=JobSheetOut, status_code=201)
def create_job_sheet(
    payload: JobSheetIn,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    items_list = [item.model_dump() for item in payload.items]
    row = JobSheet(
        company_id=company.id,
        ledger_id=payload.ledger_id,
        job_number=_next_job_number(db, company.id),
        customer_name=payload.customer_name.strip(),
        customer_phone=payload.customer_phone.strip() if payload.customer_phone else None,
        device_type=payload.device_type.strip() or "Laptop",
        brand_model=payload.brand_model.strip(),
        serial_number=payload.serial_number.strip() if payload.serial_number else None,
        device_pin_password=payload.device_pin_password.strip() if payload.device_pin_password else None,
        accessories=payload.accessories.strip() if payload.accessories else None,
        reported_issue=payload.reported_issue.strip(),
        diagnosis_notes=payload.diagnosis_notes.strip() if payload.diagnosis_notes else None,
        items_json=items_list,
        estimated_cost=payload.estimated_cost,
        advance_paid=payload.advance_paid,
        technician_name=payload.technician_name.strip() if payload.technician_name else None,
        technician_commission=payload.technician_commission,
        status=payload.status,
        promised_date=payload.promised_date.strip() if payload.promised_date else None,
    )
    db.add(row)
    _adjust_job_sheet_stock(db, company.id, [], items_list)
    db.commit()
    db.refresh(row)
    return row


@router.put("/{job_id}", response_model=JobSheetOut)
def update_job_sheet(
    job_id: int,
    payload: JobSheetIn,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    row = db.query(JobSheet).filter(JobSheet.id == job_id, JobSheet.company_id == company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Job sheet not found")
    row.ledger_id = payload.ledger_id
    row.customer_name = payload.customer_name.strip()
    row.customer_phone = payload.customer_phone.strip() if payload.customer_phone else None
    row.device_type = payload.device_type.strip() or "Laptop"
    row.brand_model = payload.brand_model.strip()
    row.serial_number = payload.serial_number.strip() if payload.serial_number else None
    row.device_pin_password = payload.device_pin_password.strip() if payload.device_pin_password else None
    row.accessories = payload.accessories.strip() if payload.accessories else None
    row.reported_issue = payload.reported_issue.strip()
    row.diagnosis_notes = payload.diagnosis_notes.strip() if payload.diagnosis_notes else None
    old_items = list(row.items_json or [])
    new_items = [item.model_dump() for item in payload.items]
    row.items_json = new_items
    _adjust_job_sheet_stock(db, company.id, old_items, new_items)
    row.estimated_cost = payload.estimated_cost
    row.advance_paid = payload.advance_paid
    row.technician_name = payload.technician_name.strip() if payload.technician_name else None
    row.technician_commission = payload.technician_commission
    row.status = payload.status
    row.promised_date = payload.promised_date.strip() if payload.promised_date else None
    db.commit()
    db.refresh(row)
    return row


@router.delete("/{job_id}", status_code=204)
def delete_job_sheet(
    job_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    row = db.query(JobSheet).filter(JobSheet.id == job_id, JobSheet.company_id == company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Job sheet not found")
    _adjust_job_sheet_stock(db, company.id, list(row.items_json or []), [])
    db.delete(row)
    db.commit()


@router.get("/{job_id}/pdf")
def download_job_sheet_pdf(
    job_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    from io import BytesIO
    from fastapi.responses import StreamingResponse
    from src.services.pdf_paper import render_pdf
    from src.services.pdf_templates.glytetech_template import build_glytetech_generic_doc_html

    job = db.query(JobSheet).filter(JobSheet.id == job_id, JobSheet.company_id == company.id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job sheet not found")
    tpl = getattr(company, "pdf_template", None) or "glytetech_innovations"
    notes = (
        f"Device: {job.device_type} {job.brand_model} | S/N: {job.serial_number or '—'} | "
        f"PIN/Pass: {job.device_pin_password or '—'} | Accessories: {job.accessories or 'None'}\n"
        f"Reported Problem: {job.reported_issue}"
        + (f"\nDiagnosis: {job.diagnosis_notes}" if job.diagnosis_notes else "")
    )
    html = build_glytetech_generic_doc_html(
        doc_title="REPAIR JOB SHEET",
        doc_number=job.job_number,
        doc_date=job.promised_date or "",
        party_label="CUSTOMER",
        party_name=job.customer_name,
        party_phone=job.customer_phone or "",
        items=list(job.items_json or []),
        subtotal=float(job.estimated_cost or 0),
        discount_amount=float(job.advance_paid or 0),
        total_amount=max(0.0, float(job.estimated_cost or 0) - float(job.advance_paid or 0)),
        notes=notes,
        status_label=job.status.replace("_", " ").capitalize(),
        active_company=company,
        template_id=tpl,
    )
    buf = BytesIO(render_pdf(html))
    return StreamingResponse(buf, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{job.job_number}.pdf"'})
