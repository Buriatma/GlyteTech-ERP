from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from src.api.deps import get_tenant_db, get_active_company, get_current_user, get_db
from src.models.company import CompanyProfile
from src.models.inventory import Inventory
from src.models.product import Product
from src.models.purchase_order import PurchaseOrder
from src.models.user import User

router = APIRouter()

POStatus = Literal["draft", "sent", "received", "cancelled"]


class POItem(BaseModel):
    product_id: int | None = None
    name: str = Field(..., min_length=1, max_length=200)
    qty: float = Field(default=1, gt=0)
    rate: float = Field(default=0, ge=0)


class PurchaseOrderIn(BaseModel):
    ledger_id: int | None = None
    supplier_name: str = Field(..., min_length=1, max_length=160)
    supplier_phone: str | None = Field(default=None, max_length=40)
    expected_date: str | None = Field(default=None, max_length=32)
    notes: str | None = None
    items: list[POItem] = Field(default_factory=list)
    status: POStatus = "draft"


class PurchaseOrderOut(BaseModel):
    id: int
    company_id: int
    ledger_id: int | None = None
    po_number: str
    supplier_name: str
    supplier_phone: str | None = None
    expected_date: str | None = None
    notes: str | None = None
    items_json: list[POItem] = Field(default_factory=list)
    total_amount: float
    status: str

    class Config:
        from_attributes = True


def _next_po_number(db: Session, company_id: int) -> str:
    count = db.query(PurchaseOrder).filter(PurchaseOrder.company_id == company_id).count()
    return f"PO-{count + 1:04d}"


@router.get("/", response_model=list[PurchaseOrderOut])
def list_purchase_orders(
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    return (
        db.query(PurchaseOrder)
        .filter(PurchaseOrder.company_id == company.id)
        .order_by(PurchaseOrder.id.desc())
        .all()
    )


@router.post("/", response_model=PurchaseOrderOut, status_code=201)
def create_purchase_order(
    payload: PurchaseOrderIn,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    items_list = [it.model_dump() for it in payload.items]
    total = sum(float(it["qty"]) * float(it["rate"]) for it in items_list)
    row = PurchaseOrder(
        company_id=company.id,
        ledger_id=payload.ledger_id,
        po_number=_next_po_number(db, company.id),
        supplier_name=payload.supplier_name.strip(),
        supplier_phone=payload.supplier_phone.strip() if payload.supplier_phone else None,
        expected_date=payload.expected_date.strip() if payload.expected_date else None,
        notes=payload.notes.strip() if payload.notes else None,
        items_json=items_list,
        total_amount=total,
        status=payload.status,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.post("/{po_id}/receive", response_model=PurchaseOrderOut)
def receive_purchase_order(
    po_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    """Mark PO received and auto-add quantities to Inventory for tracked products."""
    row = db.query(PurchaseOrder).filter(PurchaseOrder.id == po_id, PurchaseOrder.company_id == company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Purchase order not found")
    if row.status != "received":
        for it in row.items_json or []:
            pid = it.get("product_id")
            qty = Decimal(str(it.get("qty") or 0))
            if not pid or qty <= 0:
                continue
            prod = db.query(Product).filter(Product.id == int(pid), Product.company_id == company.id).first()
            if not prod or not getattr(prod, "maintain_inventory", False):
                continue
            inv = db.query(Inventory).filter(Inventory.product_id == int(pid)).first()
            if inv:
                inv.quantity = Decimal(str(inv.quantity or 0)) + qty
        row.status = "received"
        db.commit()
        db.refresh(row)
    return row


@router.delete("/{po_id}", status_code=204)
def delete_purchase_order(
    po_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    row = db.query(PurchaseOrder).filter(PurchaseOrder.id == po_id, PurchaseOrder.company_id == company.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Purchase order not found")
    db.delete(row)
    db.commit()


@router.get("/{po_id}/pdf")
def download_po_pdf(
    po_id: int,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    from io import BytesIO
    from fastapi.responses import StreamingResponse
    from src.services.pdf_paper import render_pdf
    from src.services.pdf_templates.glytetech_template import build_glytetech_generic_doc_html

    po = db.query(PurchaseOrder).filter(PurchaseOrder.id == po_id, PurchaseOrder.company_id == company.id).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase order not found")
    tpl = getattr(company, "pdf_template", None) or "glytetech_innovations"
    html = build_glytetech_generic_doc_html(
        doc_title="PURCHASE ORDER",
        doc_number=po.po_number,
        doc_date=po.expected_date or "",
        party_label="SUPPLIER / VENDOR",
        party_name=po.supplier_name,
        party_phone=po.supplier_phone or "",
        items=list(po.items_json or []),
        subtotal=float(po.total_amount or 0),
        total_amount=float(po.total_amount or 0),
        notes=po.notes or "",
        status_label=po.status.capitalize(),
        active_company=company,
        template_id=tpl,
    )
    buf = BytesIO(render_pdf(html))
    return StreamingResponse(buf, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{po.po_number}.pdf"'})
