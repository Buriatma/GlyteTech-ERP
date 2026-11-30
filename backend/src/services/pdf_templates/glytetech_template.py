"""GlyteTech Inovations (Green) & GlyteTech (Blue) sales invoice PDF templates."""

from __future__ import annotations

import html as html_lib
from typing import Any

from src.core.currency import resolve_currency_code
from src.models.company import CompanyProfile
from src.models.company_account import CompanyAccount
from src.models.invoice import Invoice
from src.models.product import Product

from .builders import _amount_in_words_indian, _fmt_currency, _pdf_display_quantity, _pdf_display_unit, _pdf_unit_price


def _e(value: Any) -> str:
    return html_lib.escape(str(value or ""))


def _safe_rich_html(value: Any) -> str:
    import re

    raw = str(value or "").strip()
    if not raw:
        return ""
    if "<" not in raw:
        return _e(raw)
    cleaned = re.sub(r"<\s*(script|iframe|object|embed|style)[^>]*>.*?<\s*/\s*\1\s*>", "", raw, flags=re.I | re.S)
    cleaned = re.sub(r"\son\w+\s*=\s*(['\"]).*?\1", "", cleaned, flags=re.I | re.S)
    cleaned = re.sub(r"javascript:", "", cleaned, flags=re.I)
    return cleaned


def _theme_tokens(template_id: str) -> dict[str, str]:
    if template_id == "glytetech_blue":
        return {
            "primary": "#2563eb",
            "primary_dark": "#1d4ed8",
            "soft_bg": "#eff6ff",
            "soft_bg_2": "#dbeafe",
            "soft_border": "#93c5fd",
            "dark_text": "#1e40af",
        }
    return {
        "primary": "#10b981",
        "primary_dark": "#059669",
        "soft_bg": "#ecfdf5",
        "soft_bg_2": "#d1fae5",
        "soft_border": "#a7f3d0",
        "dark_text": "#047857",
    }


def _qr_data_uri(upi_link: str) -> str:
    try:
        import io
        import segno

        qr = segno.make(upi_link)
        buf = io.BytesIO()
        qr.save(buf, kind="png", scale=4, border=1)
        import base64

        return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    except Exception:
        return ""


def build_glytetech_invoice_html(
    invoice: Invoice,
    products: list[Product],
    invoice_bank_accounts: list[CompanyAccount] | None = None,
    active_company: CompanyProfile | None = None,
    template_id: str = "glytetech_innovations",
    copy_label: str = "Original",
    settlement: dict[str, float] | None = None,
    paper: str = "a4",
) -> str:
    t = _theme_tokens(template_id)
    currency = resolve_currency_code(getattr(invoice, "currency_code", None))
    product_map = {p.id: p for p in products}

    company_name = getattr(invoice, "company_name", None) or (active_company.name if active_company else "GlyteTech")
    company_address = getattr(invoice, "company_address", None) or (active_company.address if active_company else "")
    company_phone = getattr(invoice, "company_phone", None) or (active_company.phone_number if active_company else "")
    company_email = getattr(invoice, "company_email", None) or (active_company.email if active_company else "")
    company_website = getattr(invoice, "company_website", None) or (active_company.website if active_company else "")
    company_gstin = getattr(invoice, "company_gst", None) or (active_company.gst if active_company else "")

    logo_data = getattr(invoice, "company_logo_data", None) or (active_company.logo_data if active_company else None)
    logo_mime = getattr(invoice, "company_logo_mime_type", None) or (active_company.logo_mime_type if active_company else None)
    logo_uri = f"data:{logo_mime};base64,{logo_data}" if logo_data and logo_mime else ""

    sig_data = active_company.signature_data if active_company else None
    sig_mime = active_company.signature_mime_type if active_company else None
    sig_uri = f"data:{sig_mime};base64,{sig_data}" if sig_data and sig_mime else ""

    doc_title = "PURCHASE BILL" if getattr(invoice, "voucher_type", "sales") == "purchase" else ("TAX INVOICE" if company_gstin else "INVOICE")
    if template_id == "custom" and active_company:
        custom_cfg = getattr(active_company, "pdf_custom_config", None) or {}
        if custom_cfg.get("customTitle"):
            doc_title = str(custom_cfg["customTitle"])
        if getattr(active_company, "pdf_accent_color", None):
            t["primary"] = active_company.pdf_accent_color
            t["primary_dark"] = active_company.pdf_accent_color
    invoice_no = getattr(invoice, "invoice_number", "") or ""
    inv_date = str(getattr(invoice, "invoice_date", "") or "")
    due_date = str(getattr(invoice, "due_date", "") or "")
    status_label = str(getattr(invoice, "status", "issued") or "issued").capitalize()
    place_of_supply = getattr(invoice, "place_of_supply", "") or ""

    buyer_name = getattr(invoice, "buyer_name", "") or "Customer"
    buyer_address = getattr(invoice, "buyer_address", "") or ""
    buyer_phone = getattr(invoice, "buyer_phone", "") or ""
    buyer_email = getattr(invoice, "buyer_email", "") or ""
    buyer_gst = getattr(invoice, "buyer_gst", "") or ""
    shipping_address = getattr(invoice, "shipping_address", "") or ""

    # Bank & UPI details
    bank_acct = next((a for a in (invoice_bank_accounts or []) if a.account_type == "bank"), None)
    bank_name = (bank_acct.bank_name if bank_acct else None) or (active_company.bank_name if active_company else "") or ""
    bank_acc_no = (bank_acct.account_number if bank_acct else None) or (active_company.account_number if active_company else "") or ""
    bank_ifsc = (bank_acct.ifsc_code if bank_acct else None) or (active_company.ifsc_code if active_company else "") or ""
    bank_holder = (bank_acct.account_name if bank_acct else None) or (active_company.account_name if active_company else "") or company_name
    upi_id = (bank_acct.upi_vpa if bank_acct else None) or ""
    if not upi_id and invoice_bank_accounts:
        upi_id = next((a.upi_vpa for a in invoice_bank_accounts if a.upi_vpa), "") or ""

    # Items & Totals
    items_rows_html = []
    subtotal = 0.0
    for idx, item in enumerate(getattr(invoice, "items", []) or [], start=1):
        prod = product_map.get(getattr(item, "product_id", None))
        name = getattr(item, "product_name", None) or (prod.name if prod else "Item")
        desc = getattr(item, "description", None) or ""
        hsn = getattr(item, "hsn_sac", None) or (prod.hsn_sac if prod else None) or "—"
        qty = float(_pdf_display_quantity(item))
        unit = _pdf_display_unit(item, prod)
        rate = float(_pdf_unit_price(item))
        row_total = rate * qty
        subtotal += row_total
        desc_html = f'<div class="item-desc">{_safe_rich_html(desc)}</div>' if desc else ""
        items_rows_html.append(
            f"""
            <tr>
              <td class="item-num">{idx}</td>
              <td><div class="item-name">{_e(name)}</div>{desc_html}</td>
              <td class="text-center"><span class="hsn-box">{_e(hsn)}</span></td>
              <td class="text-right">{qty:g} <span class="qty-uom">{_e(unit)}</span></td>
              <td class="text-right">{_e(_fmt_currency(rate, currency))}</td>
              <td class="text-right amount-val">{_e(_fmt_currency(row_total, currency))}</td>
            </tr>
            """
        )

    discount_amt = float(getattr(invoice, "discount_amount", 0) or 0)
    taxable_total = max(0.0, subtotal - discount_amt)
    cgst = float(getattr(invoice, "cgst_amount", 0) or 0)
    sgst = float(getattr(invoice, "sgst_amount", 0) or 0)
    igst = float(getattr(invoice, "igst_amount", 0) or 0)
    total_tax = float(getattr(invoice, "total_tax_amount", 0) or (cgst + sgst + igst))
    invoice_total = float(getattr(invoice, "total_amount", 0) or (taxable_total + total_tax))

    paid_amount = float((settlement or {}).get("paid_amount", 0) or 0)
    amount_due = max(0.0, invoice_total - paid_amount)
    is_fully_paid = invoice_total > 0 and amount_due <= 0.01

    upi_uri = f"upi://pay?pa={upi_id}&pn={company_name}&am={amount_due:.2f}&cu=INR&tn=Invoice%20{invoice_no}" if upi_id and amount_due > 0 else ""
    qr_img = _qr_data_uri(upi_uri) if upi_uri else ""

    terms_list = getattr(active_company, "terms", []) if active_company else []
    terms_html = (
        "".join(f"<li>{_e(term.content)}</li>" for term in terms_list)
        if terms_list
        else "<li>No terms and conditions specified.</li>"
    )

    logo_block = (
        f'<td class="logo-cell"><div class="logo-box"><img src="{logo_uri}" alt="Logo" /></div></td>'
        if logo_uri
        else ""
    )

    sig_block = (
        f'<img src="{sig_uri}" alt="Signature" style="max-height:36px;max-width:130px;display:block;margin:0 auto 4px auto;" />'
        if sig_uri
        else '<div style="height:26px;"></div>'
    )

    tax_rows_html = ""
    if cgst > 0:
        tax_rows_html += f'<div class="total-line tax-highlight"><span class="total-label">CGST</span><span class="total-value">+ {_e(_fmt_currency(cgst, currency))}</span></div>'
    if sgst > 0:
        tax_rows_html += f'<div class="total-line tax-highlight"><span class="total-label">SGST</span><span class="total-value">+ {_e(_fmt_currency(sgst, currency))}</span></div>'
    if igst > 0:
        tax_rows_html += f'<div class="total-line tax-highlight"><span class="total-label">IGST</span><span class="total-value">+ {_e(_fmt_currency(igst, currency))}</span></div>'
    if total_tax > 0 and cgst == 0 and sgst == 0 and igst == 0:
        tax_rows_html += f'<div class="total-line tax-highlight"><span class="total-label">GST Tax</span><span class="total-value">+ {_e(_fmt_currency(total_tax, currency))}</span></div>'

    discount_row_html = (
        f'<div class="total-line discount-highlight"><span class="total-label">Discount</span><span class="total-value">- {_e(_fmt_currency(discount_amt, currency))}</span></div>'
        if discount_amt > 0
        else ""
    )

    partial_row_html = (
        f'<div class="total-line advance-highlight"><span class="total-label">Partial Payment</span><span class="total-value">- {_e(_fmt_currency(paid_amount, currency))}</span></div>'
        if paid_amount > 0 and not is_fully_paid
        else ""
    )

    due_or_paid_html = (
        '<div class="payment-status-paid"><span class="payment-status-label">Payment Status</span><span class="payment-status-value">PAID</span></div>'
        if is_fully_paid
        else f'<div class="total-line balance-line"><span class="total-label">Amount Due</span><span class="total-value">{_e(_fmt_currency(amount_due, currency))}</span></div>'
    )

    qr_card_html = (
        f"""
        <td style="width: 14px;"></td>
        <td class="qr-card">
          <div class="qr-title">Scan to Pay</div>
          <div class="qr-box"><img src="{qr_img}" alt="UPI QR" style="width:78px;height:78px;" /></div>
          <div class="qr-amount">{_e(_fmt_currency(amount_due, currency))}</div>
          <div class="qr-info">UPI: <strong>{_e(upi_id)}</strong></div>
        </td>
        """
        if qr_img
        else ""
    )

    ship_cell_html = (
        f"""
        <td class="ship-pane">
          <div class="card-title">SHIPPING ADDRESS</div>
          <div class="bill-to-content">{_e(shipping_address)}</div>
        </td>
        """
        if shipping_address
        else ""
    )

    page_size = "A5" if paper == "a5" else "A4"
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>{_e(doc_title)} {_e(invoice_no)}</title>
<style>
@page {{ size: {page_size}; margin: 6mm; }}
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
body {{ font-family: "Helvetica Neue", Arial, sans-serif; font-size: 9.5px; color: #0f172a; line-height: 1.45; background: #ffffff; }}
.header-section {{ background-color: {t['primary_dark']}; background: linear-gradient(135deg, {t['primary']} 0%, {t['primary_dark']} 100%); color: #ffffff; padding: 14px 20px; border-radius: 8px 8px 0 0; }}
.header-table {{ width: 100%; border-collapse: collapse; }}
.logo-cell {{ width: 62px; vertical-align: middle; padding-right: 10px; }}
.logo-box {{ background: #ffffff; width: 52px; height: 52px; border-radius: 8px; text-align: center; padding: 5px; }}
.logo-box img {{ max-width: 42px; max-height: 42px; }}
.company-name {{ font-size: 17px; font-weight: 800; letter-spacing: 0.6px; color: #ffffff; margin-bottom: 3px; }}
.company-meta {{ font-size: 8px; color: #ffffff; opacity: 0.94; line-height: 1.45; }}
.doc-section {{ text-align: right; vertical-align: middle; color: #ffffff; }}
.doc-type {{ font-size: 19px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; }}
.doc-number {{ font-size: 10px; font-weight: 600; margin-top: 2px; }}
.copy-badge {{ display: inline-block; font-size: 7.5px; padding: 2px 6px; border: 1px solid rgba(255,255,255,0.5); border-radius: 4px; margin-top: 4px; }}
.content {{ padding: 14px 4px; }}
.grid-table {{ width: 100%; border-collapse: collapse; margin-bottom: 14px; }}
.bill-to-card {{ width: 62%; border: 1.5px solid #e2e8f0; border-left: 4px solid {t['primary']}; border-radius: 8px; padding: 10px 12px; vertical-align: top; }}
.ship-pane {{ padding-left: 12px; border-left: 1px solid #e2e8f0; vertical-align: top; }}
.dates-card {{ width: 36%; background: #f8fafc; border: 1.5px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; vertical-align: top; }}
.card-title {{ font-size: 8.5px; font-weight: 800; color: {t['primary']}; text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 6px; }}
.bill-to-content {{ font-size: 8.5px; color: #334155; line-height: 1.55; }}
.date-row {{ width: 100%; border-bottom: 1px solid #e2e8f0; padding: 3px 0; font-size: 8px; }}
.date-label {{ color: #64748b; font-weight: 600; }}
.date-value {{ float: right; color: #0f172a; font-weight: 700; }}
.section-header {{ font-size: 9.5px; font-weight: 800; color: #0f172a; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 6px; border-left: 3px solid {t['primary']}; padding-left: 7px; }}
.items-table {{ width: 100%; border-collapse: collapse; margin-bottom: 14px; border: 1px solid #e2e8f0; }}
.items-table thead th {{ background-color: {t['primary_dark']}; color: #ffffff; padding: 8px 7px; font-size: 8px; font-weight: 700; text-transform: uppercase; text-align: left; }}
.items-table tbody td {{ padding: 8px 7px; font-size: 8.5px; color: #334155; border-bottom: 1px solid #e2e8f0; vertical-align: top; }}
.item-num {{ font-weight: 800; color: {t['primary']}; }}
.item-name {{ font-weight: 700; color: #0f172a; }}
.item-desc {{ font-size: 7.5px; color: #475569; margin-top: 3px; border-left: 2px solid {t['soft_border']}; padding-left: 6px; }}
.hsn-box {{ background: #f8fafc; border: 1px solid #e2e8f0; padding: 1px 5px; border-radius: 3px; font-size: 7.5px; font-weight: 700; }}
.text-right {{ text-align: right; }}
.text-center {{ text-align: center; }}
.qty-uom {{ font-size: 7px; color: #64748b; }}
.amount-val {{ font-weight: 800; color: #0f172a; }}
.payment-card, .totals-card {{ width: 49%; border: 1.5px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; vertical-align: top; }}
.summary-title {{ font-size: 9px; font-weight: 800; color: {t['primary']}; text-transform: uppercase; border-bottom: 1.5px solid {t['soft_bg_2']}; padding-bottom: 5px; margin-bottom: 8px; }}
.bank-box {{ background: {t['soft_bg']}; border: 1px solid {t['soft_border']}; border-radius: 6px; padding: 8px 10px; font-size: 8px; }}
.bank-row {{ padding: 2px 0; }}
.bank-label {{ color: #64748b; font-weight: 600; }}
.bank-value {{ float: right; font-weight: 700; color: #0f172a; }}
.total-line {{ padding: 5px 6px; font-size: 8.5px; border-bottom: 1px solid #e2e8f0; }}
.total-label {{ color: #475569; font-weight: 600; }}
.total-value {{ float: right; font-weight: 700; color: #0f172a; }}
.discount-highlight {{ background: {t['soft_bg']}; border-left: 3px solid {t['primary']}; }}
.tax-highlight {{ background: #fff7ed; border-left: 3px solid #f97316; }}
.advance-highlight {{ background: #e0f2fe; border-left: 3px solid #0ea5e9; }}
.balance-line {{ background: #fef3c7; border: 1.5px solid #fbbf24; border-radius: 6px; margin-top: 6px; font-weight: 900; font-size: 9.5px; }}
.payment-status-paid {{ background: #dcfce7; border: 1.5px solid #22c55e; border-radius: 6px; padding: 7px 8px; margin-top: 6px; font-weight: 900; color: #15803d; }}
.payment-status-value {{ float: right; font-size: 12px; }}
.amount-words {{ margin-top: 8px; padding: 6px 8px; background: #fef3c7; border-left: 3px solid #f59e0b; font-size: 7.5px; font-style: italic; }}
.terms-card {{ background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 8px; padding: 10px 12px; vertical-align: top; }}
.terms-body {{ font-size: 7.5px; color: #475569; padding-left: 14px; }}
.qr-card {{ width: 32%; border: 1.5px solid #e2e8f0; border-radius: 8px; padding: 10px; text-align: center; vertical-align: top; }}
.qr-title {{ font-size: 8px; font-weight: 800; color: {t['primary']}; text-transform: uppercase; margin-bottom: 5px; }}
.qr-amount {{ font-weight: 800; font-size: 9px; margin-top: 4px; }}
.qr-info {{ font-size: 7px; color: #475569; }}
.thank-you {{ text-align: center; padding: 10px; background: {t['soft_bg']}; border: 1px solid {t['soft_border']}; border-radius: 6px; margin-bottom: 12px; }}
.thank-text {{ font-size: 9.5px; font-weight: 800; color: {t['dark_text']}; }}
.footer-table {{ width: 100%; border-top: 1.5px solid #e2e8f0; padding-top: 8px; font-size: 7.5px; color: #64748b; }}
.authorized-line {{ width: 140px; border-top: 1.5px solid #0f172a; margin: 4px auto 0 auto; padding-top: 4px; font-weight: 800; color: #334155; text-align: center; text-transform: uppercase; font-size: 7px; }}
</style>
</head>
<body>
<div class="header-section">
  <table class="header-table">
    <tr>
      {logo_block}
      <td style="vertical-align: middle;">
        <div class="company-name">{_e(company_name)}</div>
        <div class="company-meta">
          {f'<div>{_e(company_address)}</div>' if company_address else ''}
          {f'<div>{_e(company_phone)}</div>' if company_phone else ''}
          {f'<div>{_e(company_email)}{" | " + _e(company_website) if company_email and company_website else _e(company_website)}</div>' if company_email or company_website else ''}
        </div>
      </td>
      <td class="doc-section">
        <div class="doc-type">{_e(doc_title)}</div>
        <div class="doc-number">{_e(invoice_no)}</div>
        {f'<div style="font-size:8px;margin-top:2px;">GST No. {_e(company_gstin)}</div>' if company_gstin else ''}
        <div class="copy-badge">{_e(copy_label)}</div>
      </td>
    </tr>
  </table>
</div>

<div class="content">
  <table class="grid-table">
    <tr>
      <td class="bill-to-card">
        <table style="width:100%;border-collapse:collapse;">
          <tr>
            <td style="vertical-align:top;">
              <div class="card-title">BILL TO</div>
              <div class="bill-to-content">
                <strong style="color:#0f172a;font-size:9.5px;">{_e(buyer_name)}</strong><br/>
                {f'{_e(buyer_address)}<br/>' if buyer_address else ''}
                {f'<strong>Mobile:</strong> {_e(buyer_phone)}<br/>' if buyer_phone else ''}
                {f'<strong>Email:</strong> {_e(buyer_email)}<br/>' if buyer_email else ''}
                {f'<strong>GSTIN:</strong> {_e(buyer_gst)}' if buyer_gst else ''}
              </div>
            </td>
            {ship_cell_html}
          </tr>
        </table>
      </td>
      <td style="width:14px;"></td>
      <td class="dates-card">
        <div class="date-row"><span class="date-label">Invoice Date</span><span class="date-value">{_e(inv_date)}</span></div>
        {f'<div class="date-row"><span class="date-label">Due Date</span><span class="date-value">{_e(due_date)}</span></div>' if due_date else ''}
        <div class="date-row"><span class="date-label">Status</span><span class="date-value">{_e(status_label)}</span></div>
        <div class="date-row"><span class="date-label">Currency</span><span class="date-value">{_e(currency)}</span></div>
        {f'<div class="date-row"><span class="date-label">Place of Supply</span><span class="date-value">{_e(place_of_supply)}</span></div>' if place_of_supply else ''}
      </td>
    </tr>
  </table>

  <div class="section-header">Items &amp; Services</div>
  <table class="items-table">
    <thead>
      <tr>
        <th style="width:4%;">#</th>
        <th style="width:46%;">Product / Service</th>
        <th style="width:11%;text-align:center;">HSN/SAC</th>
        <th style="width:11%;text-align:right;">Qty</th>
        <th style="width:14%;text-align:right;">Unit Price</th>
        <th style="width:14%;text-align:right;">Subtotal</th>
      </tr>
    </thead>
    <tbody>
      {''.join(items_rows_html)}
    </tbody>
  </table>

  <table class="grid-table">
    <tr>
      <td class="payment-card">
        <div class="summary-title">Payment Info</div>
        <div class="bank-box">
          <div class="bank-row"><span class="bank-label">Bank Name</span><span class="bank-value">{_e(bank_name or '—')}</span></div>
          <div class="bank-row"><span class="bank-label">Account No.</span><span class="bank-value">{_e(bank_acc_no or '—')}</span></div>
          <div class="bank-row"><span class="bank-label">IFSC Code</span><span class="bank-value">{_e(bank_ifsc or '—')}</span></div>
          <div class="bank-row"><span class="bank-label">Account Name</span><span class="bank-value">{_e(bank_holder or '—')}</span></div>
          {f'<div class="bank-row"><span class="bank-label">UPI ID</span><span class="bank-value">{_e(upi_id)}</span></div>' if upi_id else ''}
        </div>
      </td>
      <td style="width:14px;"></td>
      <td class="totals-card">
        <div class="summary-title">Summary</div>
        <div class="total-line"><span class="total-label">Subtotal</span><span class="total-value">{_e(_fmt_currency(subtotal, currency))}</span></div>
        {discount_row_html}
        <div class="total-line"><span class="total-label">Net Total</span><span class="total-value">{_e(_fmt_currency(taxable_total, currency))}</span></div>
        {tax_rows_html}
        <div class="total-line" style="font-weight:800;"><span class="total-label">Invoice Total</span><span class="total-value">{_e(_fmt_currency(invoice_total, currency))}</span></div>
        {partial_row_html}
        {due_or_paid_html}
        <div class="amount-words">{_e(_amount_in_words_indian(invoice_total, currency))}</div>
      </td>
    </tr>
  </table>

  <table class="grid-table">
    <tr>
      <td class="terms-card">
        <div class="summary-title">Terms &amp; Conditions</div>
        <ul class="terms-body">{terms_html}</ul>
      </td>
      {qr_card_html}
    </tr>
  </table>

  <div class="thank-you">
    <div class="thank-text">Thank you for your business!</div>
    <div style="font-size:7.5px;color:#475569;">We appreciate your trust in {_e(company_name)}</div>
  </div>

  <table class="footer-table">
    <tr>
      <td>
        <strong>Need Help?</strong>
        {f' Call {_e(company_phone)}' if company_phone else ''}
        {f' | Email {_e(company_email)}' if company_email else ''}
        <br/>
        <span style="font-style:italic;">This is a computer generated invoice.</span>
      </td>
      <td style="text-align:right;width:160px;vertical-align:bottom;">
        {sig_block}
        <div class="authorized-line">Authorized Signatory</div>
      </td>
    </tr>
  </table>
</div>
</body>
</html>"""


def build_glytetech_generic_doc_html(
    *,
    doc_title: str,
    doc_number: str,
    doc_date: str,
    party_label: str = "BILL TO",
    party_name: str,
    party_address: str = "",
    party_phone: str = "",
    party_gst: str = "",
    items: list[dict[str, Any]],
    subtotal: float,
    discount_amount: float = 0.0,
    tax_amount: float = 0.0,
    total_amount: float,
    notes: str = "",
    status_label: str = "",
    active_company: CompanyProfile | None = None,
    template_id: str = "glytetech_innovations",
    currency: str = "INR",
    paper: str = "a4",
) -> str:
    """Universal GlyteTech Green/Blue/Custom PDF template for Estimates, POs, Notes, Challans & Job Sheets."""
    t = _theme_tokens(template_id)
    if template_id == "custom" and active_company and getattr(active_company, "pdf_accent_color", None):
        t["primary"] = active_company.pdf_accent_color
        t["primary_dark"] = active_company.pdf_accent_color

    custom_cfg = (getattr(active_company, "pdf_custom_config", None) or {}) if active_company else {}
    show_logo = custom_cfg.get("showLogo", True)
    show_gstin = custom_cfg.get("showGstin", True)
    show_hsn = custom_cfg.get("showHsn", True)
    show_sig = custom_cfg.get("showSig", True)
    footer_note = custom_cfg.get("customFooter") or "Thank you for your business!"

    company_name = (active_company.name if active_company else None) or "GlyteTech"
    company_address = (active_company.address if active_company else None) or ""
    company_phone = (active_company.phone_number if active_company else None) or ""
    company_email = (active_company.email if active_company else None) or ""
    company_website = (active_company.website if active_company else None) or ""
    company_gstin = (active_company.gst if active_company else None) or ""

    logo_data = active_company.logo_data if (active_company and show_logo) else None
    logo_mime = active_company.logo_mime_type if active_company else None
    logo_uri = f"data:{logo_mime};base64,{logo_data}" if logo_data and logo_mime else ""

    sig_data = active_company.signature_data if (active_company and show_sig) else None
    sig_mime = active_company.signature_mime_type if active_company else None
    sig_uri = f"data:{sig_mime};base64,{sig_data}" if sig_data and sig_mime else ""

    logo_block = (
        f'<td style="width:62px;vertical-align:middle;padding-right:10px;"><div style="background:#fff;width:52px;height:52px;border-radius:8px;text-align:center;padding:5px;"><img src="{logo_uri}" alt="Logo" style="max-width:42px;max-height:42px;" /></div></td>'
        if logo_uri
        else ""
    )
    sig_block = (
        f'<img src="{sig_uri}" alt="Signature" style="max-height:36px;max-width:130px;display:block;margin:0 auto 4px auto;" />'
        if sig_uri
        else '<div style="height:26px;"></div>'
    )

    rows_html = []
    for idx, it in enumerate(items, start=1):
        name = it.get("name") or "Item"
        hsn = it.get("hsn") or "—"
        qty = float(it.get("qty") or 1)
        rate = float(it.get("rate") or 0)
        line_total = float(it.get("total") if it.get("total") is not None else qty * rate)
        hsn_cell = f'<td style="text-align:center;"><span style="background:#f8fafc;border:1px solid #e2e8f0;padding:1px 5px;border-radius:3px;font-size:7.5px;font-weight:700;">{_e(hsn)}</span></td>' if show_hsn else ""
        rows_html.append(
            f"""<tr>
              <td style="font-weight:800;color:{t['primary']};">{idx}</td>
              <td><strong>{_e(name)}</strong></td>
              {hsn_cell}
              <td style="text-align:right;">{qty:g}</td>
              <td style="text-align:right;">{_e(_fmt_currency(rate, currency))}</td>
              <td style="text-align:right;font-weight:800;">{_e(_fmt_currency(line_total, currency))}</td>
            </tr>"""
        )

    hsn_th = '<th style="width:12%;text-align:center;">HSN/SAC</th>' if show_hsn else ""
    page_size = "A5" if paper == "a5" else "A4"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>{_e(doc_title)} {_e(doc_number)}</title>
<style>
@page {{ size: {page_size}; margin: 6mm; }}
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
body {{ font-family: "Helvetica Neue", Arial, sans-serif; font-size: 9.5px; color: #0f172a; line-height: 1.45; background: #ffffff; }}
.header {{ background-color: {t['primary_dark']}; background: linear-gradient(135deg, {t['primary']} 0%, {t['primary_dark']} 100%); color: #ffffff; padding: 14px 20px; border-radius: 8px 8px 0 0; }}
.items {{ width: 100%; border-collapse: collapse; margin: 12px 0; border: 1px solid #e2e8f0; }}
.items th {{ background: {t['primary_dark']}; color: #fff; padding: 8px 7px; font-size: 8px; text-transform: uppercase; text-align: left; }}
.items td {{ padding: 8px 7px; font-size: 8.5px; border-bottom: 1px solid #e2e8f0; }}
.box {{ border: 1.5px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; }}
</style>
</head>
<body>
<div class="header">
  <table style="width:100%;border-collapse:collapse;">
    <tr>
      {logo_block}
      <td style="vertical-align:middle;">
        <div style="font-size:17px;font-weight:800;color:#fff;">{_e(company_name)}</div>
        <div style="font-size:8px;color:#fff;opacity:0.92;">
          {f'<div>{_e(company_address)}</div>' if company_address else ''}
          {f'<div>{_e(company_phone)} | {_e(company_email)}</div>' if company_phone or company_email else ''}
          {f'<div>{_e(company_website)}</div>' if company_website else ''}
        </div>
      </td>
      <td style="text-align:right;vertical-align:middle;color:#fff;">
        <div style="font-size:18px;font-weight:800;text-transform:uppercase;">{_e(doc_title)}</div>
        <div style="font-size:10px;font-weight:600;">{_e(doc_number)}</div>
        {f'<div style="font-size:8px;">GSTIN: {_e(company_gstin)}</div>' if (show_gstin and company_gstin) else ''}
      </td>
    </tr>
  </table>
</div>

<div style="padding:14px 4px;">
  <table style="width:100%;border-collapse:collapse;margin-bottom:12px;">
    <tr>
      <td class="box" style="width:60%;border-left:4px solid {t['primary']};vertical-align:top;">
        <div style="font-size:8.5px;font-weight:800;color:{t['primary']};margin-bottom:4px;">{_e(party_label)}</div>
        <div style="font-weight:700;font-size:9.5px;">{_e(party_name)}</div>
        {f'<div>{_e(party_address)}</div>' if party_address else ''}
        {f'<div>Phone: {_e(party_phone)}</div>' if party_phone else ''}
        {f'<div>GSTIN: {_e(party_gst)}</div>' if (show_gstin and party_gst) else ''}
      </td>
      <td style="width:14px;"></td>
      <td class="box" style="width:36%;background:#f8fafc;vertical-align:top;">
        <div style="padding:3px 0;border-bottom:1px solid #e2e8f0;"><span style="color:#64748b;">Date</span><strong style="float:right;">{_e(doc_date)}</strong></div>
        {f'<div style="padding:3px 0;border-bottom:1px solid #e2e8f0;"><span style="color:#64748b;">Status</span><strong style="float:right;">{_e(status_label)}</strong></div>' if status_label else ''}
        <div style="padding:3px 0;"><span style="color:#64748b;">Currency</span><strong style="float:right;">{_e(currency)}</strong></div>
      </td>
    </tr>
  </table>

  <table class="items">
    <thead>
      <tr>
        <th style="width:5%;">#</th>
        <th>Item / Description</th>
        {hsn_th}
        <th style="width:10%;text-align:right;">Qty</th>
        <th style="width:14%;text-align:right;">Rate</th>
        <th style="width:15%;text-align:right;">Total</th>
      </tr>
    </thead>
    <tbody>
      {''.join(rows_html) if rows_html else '<tr><td colspan="6" style="text-align:center;">No line items</td></tr>'}
    </tbody>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-bottom:12px;">
    <tr>
      <td class="box" style="width:54%;vertical-align:top;">
        <div style="font-size:8.5px;font-weight:800;color:{t['primary']};margin-bottom:4px;">NOTES</div>
        <div style="font-size:8px;color:#475569;">{_e(notes or footer_note)}</div>
      </td>
      <td style="width:14px;"></td>
      <td class="box" style="width:42%;vertical-align:top;">
        <div style="padding:4px 0;border-bottom:1px solid #e2e8f0;"><span>Subtotal</span><strong style="float:right;">{_e(_fmt_currency(subtotal, currency))}</strong></div>
        {f'<div style="padding:4px 0;border-bottom:1px solid #e2e8f0;"><span>Discount</span><strong style="float:right;">- {_e(_fmt_currency(discount_amount, currency))}</strong></div>' if discount_amount > 0 else ''}
        {f'<div style="padding:4px 0;border-bottom:1px solid #e2e8f0;"><span>GST Tax</span><strong style="float:right;">+ {_e(_fmt_currency(tax_amount, currency))}</strong></div>' if tax_amount > 0 else ''}
        <div style="padding:6px;background:{t['soft_bg']};border-left:3px solid {t['primary']};margin-top:4px;font-size:10px;font-weight:900;">
          <span>Total</span><span style="float:right;">{_e(_fmt_currency(total_amount, currency))}</span>
        </div>
      </td>
    </tr>
  </table>

  <table style="width:100%;border-top:1.5px solid #e2e8f0;padding-top:8px;font-size:7.5px;color:#64748b;">
    <tr>
      <td><strong>{_e(footer_note)}</strong><br/><span>This is a computer generated document.</span></td>
      <td style="text-align:right;width:160px;">
        {sig_block}
        <div style="width:140px;border-top:1.5px solid #0f172a;margin:4px auto 0 auto;padding-top:4px;font-weight:800;color:#334155;text-align:center;font-size:7px;">AUTHORIZED SIGNATORY</div>
      </td>
    </tr>
  </table>
</div>
</body>
</html>"""
