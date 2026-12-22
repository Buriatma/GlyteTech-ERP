"""TallyPrime / Tally.ERP 9 Classic Tax Invoice PDF template."""

from __future__ import annotations

import html as html_lib
import re
from collections import defaultdict
from typing import Any

from src.core.currency import resolve_currency_code
from src.models.company import CompanyProfile
from src.models.company_account import CompanyAccount
from src.models.invoice import Invoice
from src.models.product import Product

from .builders import (
    _amount_in_words_indian,
    _fmt_currency,
    _pdf_display_unit,
)


def _e(value: Any) -> str:
    return html_lib.escape(str(value or ""))


def _fmt_date(d: Any) -> str:
    if not d:
        return "—"
    try:
        return d.strftime("%d-%b-%y")
    except Exception:
        return str(d)


def _fmt_num(val: float) -> str:
    return f"{val:,.2f}"


def _safe_rich_html(value: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    if "<" not in raw:
        return _e(raw).replace("\n", "<br>")
    cleaned = re.sub(
        r"<\s*(script|iframe|object|embed|style)[^>]*>.*?<\s*/\s*\1\s*>",
        "",
        raw,
        flags=re.I | re.S,
    )
    cleaned = re.sub(r"\son\w+\s*=\s*(['\"]).*?\1", "", cleaned, flags=re.I | re.S)
    cleaned = re.sub(r"javascript:", "", cleaned, flags=re.I)
    return cleaned


def _qr_data_uri(upi_link: str) -> str:
    try:
        import base64
        import io
        import qrcode  # type: ignore

        qr = qrcode.QRCode(box_size=3, border=1)
        qr.add_data(upi_link)
        qr.make(fit=True)
        img = qr.make_image(fill_color="black", back_color="white")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return f"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode('ascii')}"
    except Exception:
        return ""


def build_tally_invoice_html(
    invoice: Invoice,
    products: list[Product],
    invoice_bank_accounts: list[CompanyAccount] | None = None,
    active_company: CompanyProfile | None = None,
    template_id: str = "tally_classic",
    copy_label: str = "ORIGINAL FOR RECIPIENT",
    settlement: dict[str, float] | None = None,
    paper: str = "a4",
    serials: dict[int, list[str]] | None = None,
) -> str:
    """Build an authentic TallyPrime / Tally.ERP 9 bordered Tax Invoice HTML document."""
    product_map = {p.id: p for p in (products or [])}
    currency = resolve_currency_code(active_company.currency_code if active_company else None)

    company_name = (active_company.name if active_company and active_company.name else "Company Name").strip()
    company_address = (active_company.address if active_company and active_company.address else "").strip()
    company_gstin = (
        getattr(active_company, "gst", None) or getattr(active_company, "gstin", None) or ""
        if active_company
        else ""
    ).strip()
    company_phone = (
        getattr(active_company, "phone_number", None) or getattr(active_company, "phone", None) or ""
        if active_company
        else ""
    ).strip()
    company_email = (active_company.email if active_company and active_company.email else "").strip()
    company_state = (getattr(active_company, "state", None) if active_company else None) or ""
    company_state_code = (getattr(active_company, "state_code", None) if active_company else None) or (
        company_gstin[:2] if len(company_gstin) >= 2 and company_gstin[:2].isdigit() else ""
    )

    sig_data = active_company.signature_data if active_company else None
    sig_mime = active_company.signature_mime_type if active_company else None
    sig_uri = f"data:{sig_mime};base64,{sig_data}" if sig_data and sig_mime else ""

    voucher_type = getattr(invoice, "voucher_type", "sales") or "sales"
    if voucher_type == "purchase":
        doc_title = "PURCHASE BILL"
    elif company_gstin:
        doc_title = "TAX INVOICE"
    else:
        doc_title = "INVOICE"

    invoice_no = getattr(invoice, "invoice_number", None) or f"INV-{invoice.id}"
    posting_date = _fmt_date(getattr(invoice, "invoice_date", None))
    due_date = _fmt_date(getattr(invoice, "due_date", None))
    place_of_supply = getattr(invoice, "place_of_supply", None) or ""
    supplier_invoice_number = getattr(invoice, "supplier_invoice_number", None) or ""

    ledger_obj = getattr(invoice, "ledger", None)
    party_name = (
        getattr(invoice, "ledger_name", None)
        or (getattr(ledger_obj, "name", None) if ledger_obj else None)
        or getattr(invoice, "customer_name", None)
        or "Cash / Walk-in Customer"
    )
    party_address = (
        getattr(invoice, "ledger_address", None)
        or (getattr(ledger_obj, "address", None) if ledger_obj else None)
        or getattr(invoice, "customer_address", None)
        or ""
    )
    party_phone = (
        (getattr(ledger_obj, "phone_number", None) if ledger_obj else None)
        or getattr(invoice, "customer_phone", None)
        or ""
    )
    party_gstin = (
        getattr(invoice, "ledger_gst", None)
        or (getattr(ledger_obj, "gst", None) if ledger_obj else None)
        or getattr(invoice, "customer_gst", None)
        or ""
    )
    party_state = (getattr(ledger_obj, "state", None) if ledger_obj else None) or place_of_supply or ""
    party_state_code = party_gstin[:2] if len(party_gstin) >= 2 and party_gstin[:2].isdigit() else ""

    ship_name = getattr(invoice, "shipping_address_label", None) or getattr(invoice, "shipping_name", None) or party_name
    ship_address = getattr(invoice, "shipping_address", None) or party_address
    ship_gstin = party_gstin

    primary_bank = invoice_bank_accounts[0] if invoice_bank_accounts else None
    bank_name = (
        getattr(primary_bank, "bank_name", None)
        or (getattr(active_company, "bank_name", None) if active_company else None)
        or "—"
    )
    bank_account_no = (
        getattr(primary_bank, "account_number", None)
        or (getattr(active_company, "account_number", None) if active_company else None)
        or "—"
    )
    bank_ifsc = (
        getattr(primary_bank, "ifsc_code", None)
        or (getattr(active_company, "ifsc_code", None) if active_company else None)
        or "—"
    )
    bank_branch = getattr(primary_bank, "branch", None) or (getattr(active_company, "bank_branch", None) if active_company else None) or ""
    upi_id = (
        getattr(primary_bank, "upi_vpa", None)
        or getattr(primary_bank, "upi_id", None)
        or (getattr(active_company, "upi_vpa", None) or getattr(active_company, "upi_id", None) if active_company else None)
        or ""
    )

    # Line items & HSN grouping
    has_hsn = any(
        bool(
            (getattr(it, "hsn_code", None)
             or getattr(it, "hsn_sac", None)
             or (getattr(product_map.get(it.product_id), "hsn_sac", None) or getattr(product_map.get(it.product_id), "hsn_code", None) if product_map.get(it.product_id) else None)
             or "").strip()
        )
        for it in (invoice.items or [])
    )
    has_item_disc = any(
        float(getattr(it, "discount_percentage", 0) or getattr(it, "discount_percent", 0) or 0) > 0
        for it in (invoice.items or [])
    )
    rows_html: list[str] = []
    subtotal = 0.0
    total_qty = 0.0
    total_cgst = 0.0
    total_sgst = 0.0
    total_igst = 0.0
    hsn_summary: dict[str, dict[str, float]] = defaultdict(
        lambda: {
            "taxable": 0.0,
            "cgst_rate": 0.0,
            "cgst": 0.0,
            "sgst_rate": 0.0,
            "sgst": 0.0,
            "igst_rate": 0.0,
            "igst": 0.0,
            "total_tax": 0.0,
        }
    )

    for idx, item in enumerate(invoice.items or [], start=1):
        prod = product_map.get(item.product_id)
        item_name = (prod.name if prod else None) or getattr(item, "product_name", None) or f"Item #{item.product_id}"
        hsn_code = (
            getattr(item, "hsn_code", None)
            or getattr(item, "hsn_sac", None)
            or (getattr(prod, "hsn_sac", None) or getattr(prod, "hsn_code", None) if prod else None)
            or "—"
        )
        desc_raw = getattr(item, "description", None) or (getattr(prod, "description", None) if prod else "") or ""
        desc_html = _safe_rich_html(desc_raw)
        qty = float(getattr(item, "quantity", 0) or 0)
        uom = _pdf_display_unit(getattr(item, "unit", None) or (getattr(prod, "unit", None) if prod else None)) or "Nos"
        rate = float(
            getattr(item, "unit_price", None)
            if getattr(item, "unit_price", None) is not None
            else (
                getattr(item, "price", None)
                if getattr(item, "price", None) is not None
                else getattr(item, "rate", 0)
            )
            or 0
        )
        disc_pct = float(getattr(item, "discount_percentage", 0) or getattr(item, "discount_percent", 0) or 0)
        taxable_amt = float(getattr(item, "taxable_amount", 0) or 0)
        bill_disc_share = float(getattr(item, "bill_discount_amount", 0) or 0)
        if bool(getattr(invoice, "tax_inclusive", False)) and taxable_amt > 0:
            line_gross = round(taxable_amt + bill_disc_share, 2)
            rate = round(line_gross / qty, 2) if qty > 0 else line_gross
        else:
            line_gross = rate * qty * (1.0 - disc_pct / 100.0) if disc_pct > 0 else rate * qty
            if line_gross <= 0 and taxable_amt > 0:
                line_gross = taxable_amt
                rate = (line_gross / qty) if qty > 0 else line_gross
        if taxable_amt <= 0:
            taxable_amt = line_gross

        cgst = float(getattr(item, "cgst_amount", 0) or 0)
        sgst = float(getattr(item, "sgst_amount", 0) or 0)
        igst = float(getattr(item, "igst_amount", 0) or 0)
        gst_rate = float(getattr(item, "gst_rate", 0) or getattr(item, "tax_rate", 0) or (getattr(prod, "gst_rate", 0) if prod else 0) or 0)

        subtotal += line_gross
        total_qty += qty
        total_cgst += cgst
        total_sgst += sgst
        total_igst += igst

        hsn_bucket = hsn_summary[str(hsn_code)]
        hsn_bucket["taxable"] += taxable_amt
        hsn_bucket["cgst"] += cgst
        hsn_bucket["sgst"] += sgst
        hsn_bucket["igst"] += igst
        hsn_bucket["total_tax"] += cgst + sgst + igst
        if gst_rate > 0:
            if igst > 0:
                hsn_bucket["igst_rate"] = gst_rate
            elif cgst > 0 or sgst > 0:
                hsn_bucket["cgst_rate"] = gst_rate / 2.0
                hsn_bucket["sgst_rate"] = gst_rate / 2.0
        elif taxable_amt > 0:
            if igst > 0:
                hsn_bucket["igst_rate"] = round((igst / taxable_amt) * 100.0, 2)
            if cgst > 0:
                hsn_bucket["cgst_rate"] = round((cgst / taxable_amt) * 100.0, 2)
            if sgst > 0:
                hsn_bucket["sgst_rate"] = round((sgst / taxable_amt) * 100.0, 2)

        item_serials = serials.get(item.id, []) if serials and getattr(item, "id", None) else []
        serial_block = f'<div class="sub-note">S/N: {_e(", ".join(item_serials))}</div>' if item_serials else ""
        desc_block = f'<div class="sub-note">{desc_html}</div>' if desc_html else ""
        disc_cell = f"{disc_pct:g} %" if disc_pct > 0 else ""

        rows_html.append(
            f"""
            <tr class="item-row">
                <td class="tc">{idx}</td>
                <td class="tl">
                    <strong>{_e(item_name)}</strong>
                    {serial_block}
                    {desc_block}
                </td>
                {f'<td class="tc">{_e(hsn_code)}</td>' if has_hsn else ''}
                <td class="tr"><strong>{qty:g} {_e(uom)}</strong></td>
                <td class="tr">{_fmt_num(rate)}</td>
                <td class="tc">{_e(uom)}</td>
                {f'<td class="tc">{_e(disc_cell)}</td>' if has_item_disc else ''}
                <td class="tr"><strong>{_fmt_num(line_gross)}</strong></td>
            </tr>
            """
        )

    if subtotal <= 0 and float(getattr(invoice, "taxable_amount", 0) or 0) > 0:
        subtotal = float(getattr(invoice, "taxable_amount", 0) or 0)

    bill_discount_sum = sum(float(getattr(it, "bill_discount_amount", 0) or 0) for it in (invoice.items or []))
    explicit_discount = getattr(invoice, "discount_amount", None)
    if explicit_discount is not None:
        discount_amount = float(explicit_discount or 0)
    elif bill_discount_sum > 0:
        discount_amount = bill_discount_sum
    else:
        disc_val = float(getattr(invoice, "discount_value", 0) or 0)
        disc_type = getattr(invoice, "discount_type", None) or ""
        discount_amount = round(subtotal * disc_val / 100.0, 2) if (disc_val > 0 and disc_type == "percentage") else disc_val

    taxable_after_discount = max(0.0, subtotal - discount_amount)
    tax_total = total_cgst + total_sgst + total_igst
    if tax_total <= 0:
        tax_total = float(
            getattr(invoice, "total_tax_amount", None)
            if getattr(invoice, "total_tax_amount", None) is not None
            else getattr(invoice, "tax_amount", 0)
            or 0
        )

    raw_total = taxable_after_discount + tax_total
    invoice_total = float(getattr(invoice, "total_amount", 0) or raw_total)
    round_off = round(invoice_total - raw_total, 2)
    if abs(round_off) < 0.005:
        round_off = 0.0

    # Tax / Ledger adjustment rows inside Tally particulars grid
    empty_mid_cells = "".join(["<td></td>" for _ in ([1] if has_hsn else [])]) + "<td></td><td></td><td></td>" + "".join(["<td></td>" for _ in ([1] if has_item_disc else [])])
    tax_rows: list[str] = []
    if discount_amount > 0:
        tax_rows.append(
            f"""
            <tr class="ledger-row">
                <td></td>
                <td class="tr"><em>Less: Discount</em></td>
                {empty_mid_cells}
                <td class="tr">-{_fmt_num(discount_amount)}</td>
            </tr>
            """
        )
    if total_cgst > 0:
        tax_rows.append(
            f"""
            <tr class="ledger-row">
                <td></td>
                <td class="tr"><strong><em>Output CGST</em></strong></td>
                {empty_mid_cells}
                <td class="tr"><strong>{_fmt_num(total_cgst)}</strong></td>
            </tr>
            """
        )
    if total_sgst > 0:
        tax_rows.append(
            f"""
            <tr class="ledger-row">
                <td></td>
                <td class="tr"><strong><em>Output SGST</em></strong></td>
                {empty_mid_cells}
                <td class="tr"><strong>{_fmt_num(total_sgst)}</strong></td>
            </tr>
            """
        )
    if total_igst > 0:
        tax_rows.append(
            f"""
            <tr class="ledger-row">
                <td></td>
                <td class="tr"><strong><em>Output IGST</em></strong></td>
                {empty_mid_cells}
                <td class="tr"><strong>{_fmt_num(total_igst)}</strong></td>
            </tr>
            """
        )
    if total_cgst == 0 and total_sgst == 0 and total_igst == 0 and tax_total > 0:
        tax_rows.append(
            f"""
            <tr class="ledger-row">
                <td></td>
                <td class="tr"><strong><em>GST / Tax</em></strong></td>
                {empty_mid_cells}
                <td class="tr"><strong>{_fmt_num(tax_total)}</strong></td>
            </tr>
            """
        )
    if round_off != 0:
        sign_prefix = "" if round_off > 0 else "-"
        tax_rows.append(
            f"""
            <tr class="ledger-row">
                <td></td>
                <td class="tr"><em>Round Off</em></td>
                {empty_mid_cells}
                <td class="tr">{sign_prefix}{_fmt_num(abs(round_off))}</td>
            </tr>
            """
        )

    # HSN summary table
    use_igst = total_igst > 0 and total_cgst == 0 and total_sgst == 0
    hsn_rows_html: list[str] = []
    sum_taxable = 0.0
    sum_cgst = 0.0
    sum_sgst = 0.0
    sum_igst = 0.0
    sum_tax_all = 0.0
    for hsn, vals in hsn_summary.items():
        sum_taxable += vals["taxable"]
        sum_cgst += vals["cgst"]
        sum_sgst += vals["sgst"]
        sum_igst += vals["igst"]
        sum_tax_all += vals["total_tax"]
        if use_igst:
            hsn_rows_html.append(
                f"""
                <tr>
                    <td class="tl">{_e(hsn)}</td>
                    <td class="tr">{_fmt_num(vals["taxable"])}</td>
                    <td class="tc">{vals["igst_rate"]:g}%</td>
                    <td class="tr">{_fmt_num(vals["igst"])}</td>
                    <td class="tr">{_fmt_num(vals["total_tax"])}</td>
                </tr>
                """
            )
        else:
            hsn_rows_html.append(
                f"""
                <tr>
                    <td class="tl">{_e(hsn)}</td>
                    <td class="tr">{_fmt_num(vals["taxable"])}</td>
                    <td class="tc">{vals["cgst_rate"]:g}%</td>
                    <td class="tr">{_fmt_num(vals["cgst"])}</td>
                    <td class="tc">{vals["sgst_rate"]:g}%</td>
                    <td class="tr">{_fmt_num(vals["sgst"])}</td>
                    <td class="tr">{_fmt_num(vals["total_tax"])}</td>
                </tr>
                """
            )

    if not has_hsn:
        hsn_table_html = ""
    elif use_igst:
        hsn_table_html = f"""
        <table class="tally-grid hsn-table">
            <thead>
                <tr>
                    <th rowspan="2" class="tl">HSN/SAC</th>
                    <th rowspan="2" class="tr">Taxable Value</th>
                    <th colspan="2" class="tc">Integrated Tax</th>
                    <th rowspan="2" class="tr">Total Tax Amount</th>
                </tr>
                <tr>
                    <th class="tc">Rate</th>
                    <th class="tr">Amount</th>
                </tr>
            </thead>
            <tbody>
                {"".join(hsn_rows_html)}
                <tr class="total-row">
                    <td class="tr"><strong>Total</strong></td>
                    <td class="tr"><strong>{_fmt_num(sum_taxable)}</strong></td>
                    <td></td>
                    <td class="tr"><strong>{_fmt_num(sum_igst)}</strong></td>
                    <td class="tr"><strong>{_fmt_num(sum_tax_all)}</strong></td>
                </tr>
            </tbody>
        </table>
        """
    else:
        hsn_table_html = f"""
        <table class="tally-grid hsn-table">
            <thead>
                <tr>
                    <th rowspan="2" class="tl">HSN/SAC</th>
                    <th rowspan="2" class="tr">Taxable Value</th>
                    <th colspan="2" class="tc">Central Tax</th>
                    <th colspan="2" class="tc">State Tax</th>
                    <th rowspan="2" class="tr">Total Tax Amount</th>
                </tr>
                <tr>
                    <th class="tc">Rate</th>
                    <th class="tr">Amount</th>
                    <th class="tc">Rate</th>
                    <th class="tr">Amount</th>
                </tr>
            </thead>
            <tbody>
                {"".join(hsn_rows_html)}
                <tr class="total-row">
                    <td class="tr"><strong>Total</strong></td>
                    <td class="tr"><strong>{_fmt_num(sum_taxable)}</strong></td>
                    <td></td>
                    <td class="tr"><strong>{_fmt_num(sum_cgst)}</strong></td>
                    <td></td>
                    <td class="tr"><strong>{_fmt_num(sum_sgst)}</strong></td>
                    <td class="tr"><strong>{_fmt_num(sum_tax_all)}</strong></td>
                </tr>
            </tbody>
        </table>
        """

    amount_words = _amount_in_words_indian(invoice_total, currency)
    tax_words = _amount_in_words_indian(tax_total, currency) if tax_total > 0 else "Zero Only"

    upi_link = ""
    if upi_id and invoice_total > 0:
        upi_link = f"upi://pay?pa={upi_id}&pn={company_name}&am={invoice_total:.2f}&cu={currency}&tn={invoice_no}"
    qr_uri = _qr_data_uri(upi_link) if upi_link else ""

    paid_amount = float((settlement or {}).get("paid", 0) or 0)
    balance_due = max(0.0, invoice_total - paid_amount)

    notes_raw = getattr(invoice, "notes", None) or (getattr(active_company, "invoice_notes", None) if active_company else None) or ""
    declaration_text = (
        _safe_rich_html(notes_raw)
        if notes_raw
        else "We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct."
    )

    jurisdiction_place = company_state or "LOCAL"
    page_size = "A5" if str(paper).lower() == "a5" else "A4"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>{_e(doc_title)} - {_e(invoice_no)}</title>
<style>
  @page {{
    size: {page_size};
    margin: 8mm;
  }}
  * {{
    box-sizing: border-box;
  }}
  body {{
    margin: 0;
    padding: 0;
    font-family: Arial, Helvetica, sans-serif;
    font-size: 9pt;
    line-height: 1.32;
    color: #000000;
    background: #ffffff;
  }}
  .tally-page {{
    width: 100%;
  }}
  .title-bar {{
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 3px;
  }}
  .title-spacer {{
    width: 160px;
  }}
  .title-main {{
    font-size: 13pt;
    font-weight: 700;
    letter-spacing: 0.4px;
    text-align: center;
  }}
  .title-copy {{
    width: 160px;
    text-align: right;
    font-size: 7.8pt;
    font-style: italic;
  }}
  table.tally-grid {{
    width: 100%;
    border-collapse: collapse;
    border: 1px solid #000000;
  }}
  table.tally-grid th,
  table.tally-grid td {{
    border: 1px solid #000000;
    padding: 3px 5px;
    vertical-align: top;
  }}
  table.items-table {{
    border-top: none;
  }}
  table.items-table thead th {{
    background: #f5f5f5;
    font-weight: 700;
    font-size: 8.5pt;
    border-bottom: 1px solid #000000;
  }}
  table.items-table tbody tr.item-row td,
  table.items-table tbody tr.ledger-row td {{
    border-top: none;
    border-bottom: none;
    padding-top: 3px;
    padding-bottom: 3px;
  }}
  table.items-table tbody tr.spacer-row td {{
    border-top: none;
    border-bottom: none;
    height: 45px;
  }}
  table.items-table tbody tr.total-row td {{
    border-top: 1px solid #000000;
    border-bottom: 1px solid #000000;
    font-weight: 700;
    background: #fafafa;
  }}
  table.hsn-table {{
    border-top: none;
    font-size: 8.2pt;
  }}
  table.hsn-table thead th {{
    background: #f5f5f5;
    font-weight: 700;
  }}
  table.hsn-table tr.total-row td {{
    background: #fafafa;
  }}
  .meta-subtable {{
    width: 100%;
    border-collapse: collapse;
  }}
  .meta-subtable td {{
    border: 1px solid #000000;
    padding: 3px 5px;
    width: 50%;
    font-size: 8.4pt;
  }}
  .meta-label {{
    font-size: 7.5pt;
    color: #222222;
    display: block;
  }}
  .meta-val {{
    font-weight: 700;
    font-size: 8.6pt;
  }}
  .party-block {{
    font-size: 8.5pt;
  }}
  .party-role {{
    font-size: 7.6pt;
    color: #222222;
    margin-bottom: 1px;
  }}
  .company-title {{
    font-size: 10.5pt;
    font-weight: 700;
  }}
  .sub-note {{
    font-size: 7.8pt;
    color: #222222;
    margin-top: 1px;
  }}
  .tl {{ text-align: left; }}
  .tc {{ text-align: center; }}
  .tr {{ text-align: right; }}
  .words-box {{
    border: 1px solid #000000;
    border-top: none;
    padding: 4px 6px;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    font-size: 8.5pt;
  }}
  .footer-grid {{
    width: 100%;
    border-collapse: collapse;
    border: 1px solid #000000;
    border-top: none;
  }}
  .footer-grid td {{
    border: 1px solid #000000;
    border-top: none;
    padding: 5px 6px;
    vertical-align: top;
    font-size: 8.2pt;
  }}
  .bank-line {{
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }}
  .sig-box {{
    text-align: right;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    min-height: 74px;
  }}
  .sig-img {{
    max-height: 36px;
    max-width: 130px;
    margin-left: auto;
    object-fit: contain;
  }}
  .bottom-note {{
    text-align: center;
    font-size: 7.8pt;
    margin-top: 5px;
  }}
  .settlement-strip {{
    margin-top: 2px;
    font-size: 7.8pt;
    display: flex;
    gap: 14px;
  }}
</style>
</head>
<body>
<div class="tally-page">
  <div class="title-bar">
    <div class="title-spacer"></div>
    <div class="title-main">{_e(doc_title)}</div>
    <div class="title-copy">({_e(copy_label)})</div>
  </div>

  <!-- Header 2-Column Seller/Buyer + Voucher Metadata -->
  <table class="tally-grid">
    <tr>
      <td style="width: 50%; padding: 0;">
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="border: none; border-bottom: 1px solid #000; padding: 5px 6px;" class="party-block">
              <div class="company-title">{_e(company_name)}</div>
              {f'<div>{_e(company_address)}</div>' if company_address else ''}
              {f'<div>GSTIN/UIN: <strong>{_e(company_gstin)}</strong></div>' if company_gstin else ''}
              {f'<div>State Name : {_e(company_state)}{f", Code : {_e(company_state_code)}" if company_state_code else ""}</div>' if (company_state or company_state_code) else ''}
              {f'<div>Contact : {_e(company_phone)}{f" | E-Mail : {_e(company_email)}" if company_email else ""}</div>' if (company_phone or company_email) else ''}
            </td>
          </tr>
          <tr>
            <td style="border: none; border-bottom: 1px solid #000; padding: 5px 6px;" class="party-block">
              <div class="party-role">Consignee (Ship to)</div>
              <div><strong>{_e(ship_name)}</strong></div>
              {f'<div>{_e(ship_address)}</div>' if ship_address else ''}
              {f'<div>GSTIN/UIN : {_e(ship_gstin)}</div>' if ship_gstin else ''}
            </td>
          </tr>
          <tr>
            <td style="border: none; padding: 5px 6px;" class="party-block">
              <div class="party-role">{"Supplier (From)" if voucher_type == "purchase" else "Buyer (Bill to)"}</div>
              <div><strong>{_e(party_name)}</strong></div>
              {f'<div>{_e(party_address)}</div>' if party_address else ''}
              {f'<div>GSTIN/UIN : <strong>{_e(party_gstin)}</strong></div>' if party_gstin else ''}
              {f'<div>State Name : {_e(party_state)}{f", Code : {_e(party_state_code)}" if party_state_code else ""}</div>' if (party_state or party_state_code) else ''}
              {f'<div>Phone : {_e(party_phone)}</div>' if party_phone else ''}
            </td>
          </tr>
        </table>
      </td>
      <td style="width: 50%; padding: 0;">
        <table class="meta-subtable">
          <tr>
            <td style="border-top: none; border-left: none;">
              <span class="meta-label">Invoice No.</span>
              <span class="meta-val">{_e(invoice_no)}</span>
            </td>
            <td style="border-top: none; border-right: none;">
              <span class="meta-label">Dated</span>
              <span class="meta-val">{_e(posting_date)}</span>
            </td>
          </tr>
          <tr>
            <td style="border-left: none;">
              <span class="meta-label">Delivery Note</span>
              <span>{_e(getattr(invoice, "delivery_note", None) or "—")}</span>
            </td>
            <td style="border-right: none;">
              <span class="meta-label">Mode/Terms of Payment</span>
              <span>{_e(getattr(invoice, "payment_terms", None) or (f"Due: {due_date}" if due_date != "—" else "—"))}</span>
            </td>
          </tr>
          <tr>
            <td style="border-left: none;">
              <span class="meta-label">Reference No. &amp; Date</span>
              <span>{_e(supplier_invoice_number or "—")}</span>
            </td>
            <td style="border-right: none;">
              <span class="meta-label">Place of Supply</span>
              <span>{_e(place_of_supply or party_state or "—")}</span>
            </td>
          </tr>
          <tr>
            <td style="border-left: none;">
              <span class="meta-label">Buyer's Order No.</span>
              <span>{_e(getattr(invoice, "po_number", None) or "—")}</span>
            </td>
            <td style="border-right: none;">
              <span class="meta-label">Due Date</span>
              <span>{_e(due_date)}</span>
            </td>
          </tr>
          <tr>
            <td style="border-left: none;">
              <span class="meta-label">Dispatch Doc No.</span>
              <span>{_e(getattr(invoice, "eway_bill_number", None) or "—")}</span>
            </td>
            <td style="border-right: none;">
              <span class="meta-label">Dispatched through</span>
              <span>{_e(getattr(invoice, "transport_mode", None) or "—")}</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>

  <!-- Line Items Table -->
  <table class="tally-grid items-table">
    <thead>
      <tr>
        <th style="width: 5%;" class="tc">Sl No.</th>
        <th style="width: {40 + (0 if has_hsn else 11) + (0 if has_item_disc else 6)}%;" class="tl">Description of Goods</th>
        {'<th style="width: 11%;" class="tc">HSN/SAC</th>' if has_hsn else ''}
        <th style="width: 12%;" class="tr">Quantity</th>
        <th style="width: 10%;" class="tr">Rate</th>
        <th style="width: 6%;" class="tc">per</th>
        {'<th style="width: 6%;" class="tc">Disc. %</th>' if has_item_disc else ''}
        <th style="width: 10%;" class="tr">Amount</th>
      </tr>
    </thead>
    <tbody>
      {"".join(rows_html)}
      {"".join(tax_rows)}
      <tr class="spacer-row">
        <td></td><td></td>{'<td></td>' if has_hsn else ''}<td></td><td></td><td></td>{'<td></td>' if has_item_disc else ''}<td></td>
      </tr>
      <tr class="total-row">
        <td></td>
        <td class="tr">Total</td>
        {'<td></td>' if has_hsn else ''}
        <td class="tr">{total_qty:g}</td>
        <td></td>
        <td></td>
        {'<td></td>' if has_item_disc else ''}
        <td class="tr">{_e(_fmt_currency(invoice_total, currency))}</td>
      </tr>
    </tbody>
  </table>

  <!-- Amount in Words -->
  <div class="words-box">
    <div>
      <div style="font-size: 7.8pt;">Amount Chargeable (in words)</div>
      <div><strong>{_e(amount_words)}</strong></div>
      {f'<div class="settlement-strip"><span>Paid: <strong>{_e(_fmt_currency(paid_amount, currency))}</strong></span><span>Balance Due: <strong>{_e(_fmt_currency(balance_due, currency))}</strong></span></div>' if paid_amount > 0 else ''}
    </div>
    <div style="font-size: 7.8pt; font-style: italic;">E. &amp; O.E</div>
  </div>

  <!-- HSN/SAC Tax Summary -->
  {hsn_table_html}

  <div class="words-box">
    <div>
      <span style="font-size: 7.8pt;">Tax Amount (in words) : </span>
      <strong>{_e(tax_words)}</strong>
    </div>
  </div>

  <!-- Bank Details + Declaration + Authorised Signatory -->
  <table class="footer-grid">
    <tr>
      <td style="width: 56%;">
        <div class="bank-line">
          <div>
            <div><strong><u>Declaration</u></strong></div>
            <div style="margin-bottom: 6px;">{declaration_text}</div>
          </div>
        </div>
        <div style="border-top: 1px solid #000; padding-top: 4px;" class="bank-line">
          <div>
            <div><strong>Company's Bank Details</strong></div>
            <div>Bank Name : <strong>{_e(bank_name)}</strong></div>
            <div>A/c No. : <strong>{_e(bank_account_no)}</strong></div>
            <div>Branch &amp; IFS Code : <strong>{_e(f"{bank_branch} & {bank_ifsc}" if bank_branch else bank_ifsc)}</strong></div>
            {f'<div>UPI ID : <strong>{_e(upi_id)}</strong></div>' if upi_id else ''}
          </div>
          {f'<img src="{qr_uri}" alt="UPI QR" style="width:62px;height:62px;border:1px solid #000;padding:2px;" />' if qr_uri else ''}
        </div>
      </td>
      <td style="width: 44%;">
        <div class="sig-box">
          <div><strong>for {_e(company_name)}</strong></div>
          <div>{f'<img src="{sig_uri}" class="sig-img" alt="Signature" />' if sig_uri else ''}</div>
          <div>Authorised Signatory</div>
        </div>
      </td>
    </tr>
  </table>

  <div class="bottom-note">
    <div>SUBJECT TO {_e(str(jurisdiction_place).upper())} JURISDICTION</div>
    <div>This is a Computer Generated Invoice</div>
  </div>
</div>
</body>
</html>"""
