from types import SimpleNamespace
from datetime import date

from src.services.pdf_templates.glytetech_template import (
    build_glytetech_generic_doc_html,
    build_glytetech_invoice_html,
)


def _sample_invoice():
    item = SimpleNamespace(
        id=1,
        product_id=10,
        quantity=2,
        unit_price=500.0,
        cgst_amount=90.0,
        sgst_amount=90.0,
        igst_amount=0.0,
        taxable_amount=1000.0,
        line_total=1180.0,
        hsn_sac="8471",
        description="SSD Drive",
        bill_discount_amount=0.0,
    )
    return SimpleNamespace(
        id=101,
        invoice_number="INV-001",
        invoice_date=date(2026, 12, 1),
        due_date=date(2026, 12, 15),
        voucher_type="sales",
        status="active",
        ledger_name="Acme Retail",
        ledger_address="123 Market St",
        ledger_gst="27ABCDE1234F1Z5",
        company_name="GlyteTech",
        company_currency_code="INR",
        taxable_amount=1000.0,
        total_tax_amount=180.0,
        total_amount=1180.0,
        items=[item],
    )


def _sample_product():
    return SimpleNamespace(id=10, name="NVMe SSD", hsn_sac="8471", unit="Pieces", description="")


def test_glytetech_invoice_subtotal_uses_unit_price_and_removes_net_total():
    inv = _sample_invoice()
    prod = _sample_product()
    for tpl in ("glytetech_innovations", "glytetech_blue"):
        html = build_glytetech_invoice_html(inv, [prod], [], template_id=tpl)
        assert "1,000.00" in html
        assert "Net Total" not in html


def test_glytetech_invoice_marks_paid_when_settlement_paid_in_full():
    inv = _sample_invoice()
    prod = _sample_product()
    html = build_glytetech_invoice_html(
        inv,
        [prod],
        [],
        template_id="glytetech_innovations",
        settlement={"paid_amount": 1180.0, "tds_amount": 0.0, "remaining_amount": 0.0},
    )
    assert "Payment Status" in html
    assert "PAID" in html
    assert "Amount Due" not in html


def test_glytetech_document_removes_net_total():
    for tpl in ("glytetech_innovations", "glytetech_blue"):
        html = build_glytetech_generic_doc_html(
            doc_title="Quotation",
            doc_number="QT-001",
            doc_date="01 Dec 2026",
            party_name="Acme Retail",
            party_address="",
            party_phone="",
            party_gst="",
            items=[{"name": "Service", "hsn": "9983", "qty": 1, "uom": "Units", "rate": 1000.0, "amount": 1000.0, "description": ""}],
            subtotal=1000.0,
            discount_amount=0.0,
            tax_amount=180.0,
            total_amount=1180.0,
            template_id=tpl,
        )
        assert "1,000.00" in html
        assert "Net Total" not in html


def test_glytetech_purchase_renders_supplier_invoice_number():
    inv = _sample_invoice()
    inv.voucher_type = "purchase"
    inv.supplier_invoice_number = "SUP-2026-099"
    prod = _sample_product()
    html = build_glytetech_invoice_html(inv, [prod], [], template_id="glytetech_innovations")
    assert "Supplier Bill #" in html
    assert "SUP-2026-099" in html
