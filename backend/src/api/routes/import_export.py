"""Unified CSV template, export, and import for customers, suppliers, and items."""

from __future__ import annotations

import csv
import io
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from src.api.deps import get_tenant_db, get_active_company, get_current_user, require_company_role
from src.core.validation import normalize_gstin, normalize_pan, pan_from_gstin
from src.db.session import get_db
from src.models.buyer import Buyer
from src.models.company import CompanyProfile
from src.models.inventory import Inventory
from src.models.product import Product
from src.models.user import User, UserRole

router = APIRouter()

UNIFIED_CSV_HEADERS = [
    "record_type",
    "name",
    "phone_number",
    "email",
    "gst",
    "pan",
    "customer_segment",
    "address",
    "sku",
    "hsn_sac",
    "price",
    "gst_rate",
    "unit",
    "stock_quantity",
    "description",
]


def _csv_response(rows: list[list], filename: str) -> StreamingResponse:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(UNIFIED_CSV_HEADERS)
    for row in rows:
        writer.writerow(row)
    data = buf.getvalue().encode("utf-8-sig")
    return StreamingResponse(
        io.BytesIO(data),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/template")
def download_csv_template(
    entity: Literal["all", "customers", "suppliers", "items"] = Query("all"),
    _: User = Depends(get_current_user),
):
    """Download a single unified CSV template for customers, suppliers, and items."""
    sample_rows: list[list] = []
    if entity in ("all", "customers"):
        sample_rows.append([
            "customer",
            "Acme Enterprises Pvt Ltd",
            "9876543210",
            "billing@acme.example",
            "27AAACR5055K1Z7",
            "AAACR5055K",
            "Enterprise",
            "12 MG Road, Navi Mumbai, Maharashtra 400705",
            "", "", "", "", "", "", "",
        ])
    if entity in ("all", "suppliers"):
        sample_rows.append([
            "supplier",
            "Metro Tech Distributors",
            "9820012345",
            "accounts@metrotech.example",
            "",
            "",
            "Wholesale",
            "Plot 8, Lamington Road, Mumbai 400007",
            "", "", "", "", "", "", "",
        ])
    if entity in ("all", "items"):
        sample_rows.append([
            "item",
            "4MP IP Dome Camera",
            "", "", "", "", "", "",
            "CAM-IP-4MP",
            "85258900",
            "2499.00",
            "18",
            "Pieces",
            "25",
            "Night vision PoE CCTV dome camera",
        ])
    return _csv_response(sample_rows, f"glytetech_erp_{entity}_template.csv")


@router.get("/export")
def export_unified_csv(
    entity: Literal["all", "customers", "suppliers", "items"] = Query("all"),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Export customers, suppliers, and/or items in the unified CSV format."""
    rows: list[list] = []
    company_id = active_company.id

    if entity in ("all", "customers", "suppliers"):
        q = db.query(Buyer).filter(Buyer.company_id == company_id, Buyer.deleted_at.is_(None))
        if entity == "customers":
            q = q.filter(Buyer.account_type.in_(("customer", "both")))
        elif entity == "suppliers":
            q = q.filter(Buyer.account_type.in_(("supplier", "both")))
        for l in q.order_by(Buyer.name.asc()).all():
            rows.append([
                l.account_type or "both",
                l.name,
                l.phone_number or "",
                l.email or "",
                l.gst or "",
                l.pan or "",
                getattr(l, "customer_segment", None) or "",
                l.address or "",
                "", "", "", "", "", "", "",
            ])

    if entity in ("all", "items"):
        products = (
            db.query(Product)
            .filter(Product.company_id == company_id)
            .order_by(Product.name.asc())
            .all()
        )
        inv_map = {
            inv.product_id: float(inv.quantity or 0)
            for inv in db.query(Inventory).filter(Inventory.company_id == company_id).all()
        }
        for p in products:
            rows.append([
                "item",
                p.name,
                "", "", "", "", "", "",
                p.sku,
                p.hsn_sac or "",
                f"{float(p.price or 0):.2f}",
                f"{float(p.gst_rate or 0):g}",
                p.unit or "Pieces",
                f"{inv_map.get(p.id, 0):g}",
                p.description or "",
            ])

    return _csv_response(rows, f"glytetech_erp_{entity}_export.csv")


@router.post("/import")
async def import_unified_csv(
    file: UploadFile = File(...),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Import customers, suppliers, and items from one unified CSV file."""
    raw = await file.read()
    try:
        text_data = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text_data = raw.decode("latin-1")

    reader = csv.DictReader(io.StringIO(text_data))
    if not reader.fieldnames:
        raise HTTPException(status_code=400, detail="CSV file is empty or missing headers.")

    company_id = active_company.id
    created = 0
    updated = 0
    skipped = 0
    errors: list[str] = []

    for idx, row in enumerate(reader, start=2):
        # Normalize keys to lowercase stripped
        r = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        rec_type = (r.get("record_type") or "customer").lower()
        name = r.get("name", "")
        if not name:
            skipped += 1
            continue

        try:
            if rec_type in ("item", "product"):
                sku = r.get("sku") or f"SKU-{idx}-{name[:6].upper().replace(' ', '')}"
                price = float(r.get("price") or 0)
                gst_rate = float(r.get("gst_rate") or 0)
                unit = r.get("unit") or "Pieces"
                hsn_sac = r.get("hsn_sac") or None
                description = r.get("description") or None
                qty_raw = r.get("stock_quantity")

                existing = (
                    db.query(Product)
                    .filter(Product.company_id == company_id, Product.sku == sku)
                    .first()
                )
                if existing:
                    existing.name = name
                    existing.price = price
                    existing.gst_rate = gst_rate
                    existing.unit = unit
                    if hsn_sac is not None:
                        existing.hsn_sac = hsn_sac
                    if description is not None:
                        existing.description = description
                    prod = existing
                    updated += 1
                else:
                    prod = Product(
                        company_id=company_id,
                        sku=sku,
                        name=name,
                        hsn_sac=hsn_sac,
                        price=price,
                        gst_rate=gst_rate,
                        unit=unit,
                        description=description,
                        maintain_inventory=True,
                    )
                    db.add(prod)
                    db.flush()
                    created += 1

                if qty_raw != "":
                    qty = float(qty_raw)
                    inv = db.query(Inventory).filter(Inventory.product_id == prod.id).first()
                    if inv:
                        inv.quantity = qty
                    else:
                        db.add(Inventory(company_id=company_id, product_id=prod.id, quantity=qty))
            else:
                account_type = rec_type if rec_type in ("customer", "supplier", "both") else "customer"
                gst = normalize_gstin(r.get("gst") or None)
                pan = normalize_pan(r.get("pan") or None) or pan_from_gstin(gst)
                phone = r.get("phone_number") or ""
                email = r.get("email") or None
                address = r.get("address") or ""
                segment = r.get("customer_segment") or None

                existing_ledger = None
                if gst:
                    existing_ledger = (
                        db.query(Buyer)
                        .filter(Buyer.company_id == company_id, Buyer.gst == gst, Buyer.deleted_at.is_(None))
                        .first()
                    )
                if not existing_ledger:
                    existing_ledger = (
                        db.query(Buyer)
                        .filter(Buyer.company_id == company_id, Buyer.name == name, Buyer.deleted_at.is_(None))
                        .first()
                    )

                if existing_ledger:
                    if address:
                        existing_ledger.address = address
                    if phone:
                        existing_ledger.phone_number = phone
                    if email:
                        existing_ledger.email = email
                    if pan:
                        existing_ledger.pan = pan
                    if segment:
                        existing_ledger.customer_segment = segment
                    existing_ledger.account_type = account_type
                    updated += 1
                else:
                    db.add(Buyer(
                        company_id=company_id,
                        name=name,
                        address=address,
                        gst=gst,
                        pan=pan,
                        account_type=account_type,
                        customer_segment=segment,
                        phone_number=phone,
                        email=email,
                    ))
                    created += 1
        except Exception as exc:
            errors.append(f"Row {idx} ({name}): {exc}")

    db.commit()
    return {
        "created": created,
        "updated": updated,
        "skipped": skipped,
        "errors": errors[:25],
    }
