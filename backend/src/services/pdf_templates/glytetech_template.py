"""GlyteTech Inovations (Green) & GlyteTech (Blue) ERPNext-exact PDF templates."""

from __future__ import annotations

import html as html_lib
import re
from typing import Any

from src.core.currency import resolve_currency_code
from src.models.company import CompanyProfile
from src.models.company_account import CompanyAccount
from src.models.invoice import Invoice
from src.models.product import Product

from .builders import (
    _amount_in_words_indian,
    _fmt_currency,
    _pdf_display_quantity,
    _pdf_display_unit,
    _pdf_unit_price,
)


def _e(value: Any) -> str:
    return html_lib.escape(str(value or ""))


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


def _theme_tokens(template_id: str, accent_override: str | None = None) -> dict[str, str]:
    if template_id == "glytetech_blue":
        return {
            "primary": "#2563eb",
            "primary_dark": "#1d4ed8",
            "header_grad": "linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)",
            "table_grad": "linear-gradient(135deg, #2563eb 0%, #1e40af 100%)",
            "mark_grad": "linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%)",
            "soft_bg": "#eff6ff",
            "soft_bg_2": "#dbeafe",
            "soft_border": "#93c5fd",
            "dark_text": "#1e40af",
            "qr_shadow": "rgba(37,99,235,0.15)",
        }
    if template_id == "custom" and accent_override:
        c = accent_override.strip()
        return {
            "primary": c,
            "primary_dark": c,
            "header_grad": f"linear-gradient(135deg, {c} 0%, {c} 100%)",
            "table_grad": f"linear-gradient(135deg, {c} 0%, {c} 100%)",
            "mark_grad": f"linear-gradient(180deg, {c} 0%, {c} 100%)",
            "soft_bg": "#f8fafc",
            "soft_bg_2": "#e2e8f0",
            "soft_border": "#cbd5e1",
            "dark_text": c,
            "qr_shadow": "rgba(15,23,42,0.15)",
        }
    return {
        "primary": "#10b981",
        "primary_dark": "#059669",
        "header_grad": "linear-gradient(135deg, #10b981 0%, #059669 100%)",
        "table_grad": "linear-gradient(135deg, #10b981 0%, #3b82f6 100%)",
        "mark_grad": "linear-gradient(180deg, #10b981 0%, #3b82f6 100%)",
        "soft_bg": "#ecfdf5",
        "soft_bg_2": "#d1fae5",
        "soft_border": "#a7f3d0",
        "dark_text": "#047857",
        "qr_shadow": "rgba(16,185,129,0.15)",
    }


def _qr_data_uri(upi_link: str) -> str:
    try:
        import base64
        import io
        import segno

        qr = segno.make(upi_link)
        buf = io.BytesIO()
        qr.save(buf, kind="png", scale=4, border=1)
        return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    except Exception:
        return ""


def _fmt_date(val: Any) -> str:
    if not val:
        return ""
    if hasattr(val, "strftime"):
        return val.strftime("%d-%m-%Y")
    return str(val)[:10]


def _currency_symbol(currency: str) -> str:
    symbols = {"INR": "₹", "USD": "$", "EUR": "€", "GBP": "£", "AED": "AED "}
    return symbols.get(currency.upper(), f"{currency} ")


def _shared_css(t: dict[str, str], paper: str = "a4") -> str:
    page_size = "A5" if paper == "a5" else "A4"
    return f"""
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Audiowide&family=Inter:wght@400;500;600;700;800;900&display=swap">
<style>
@page {{
    margin: 3mm 0 0 0 !important;
    padding: 0 !important;
    size: {page_size};
}}
@page:first {{
    margin-top: 0mm !important;
}}
* {{
    margin: 0;
    padding: 0;
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
    color-adjust: exact !important;
}}
html, body {{
    margin: 0mm !important;
    padding: 0mm !important;
    background: #ffffff !important;
    font-family: "Inter", "Helvetica Neue", Arial, sans-serif !important;
    font-size: 9px !important;
    line-height: 1.5 !important;
    color: #0f172a !important;
}}
.invoice-container {{
    width: 100%;
    min-height: 1020px;
    margin: 0 auto;
    background: #ffffff;
    position: relative;
    overflow: hidden;
    padding-bottom: 92px;
}}
.header-section {{
    padding: 16px 28px;
    position: relative;
    overflow: hidden;
    background-color: {t["primary_dark"]} !important;
    background: {t["header_grad"]} !important;
    color: #ffffff !important;
}}
.header-bg-circle {{
    position: absolute;
    top: -60px;
    right: -60px;
    width: 200px;
    height: 200px;
    background: rgba(255,255,255,0.08);
    border-radius: 50%;
}}
.header-content {{
    position: relative;
    z-index: 1;
    display: table;
    width: 100%;
}}
.company-section {{
    display: table-cell;
    width: 68%;
    vertical-align: middle;
}}
.doc-section {{
    display: table-cell;
    width: 32%;
    vertical-align: middle;
    text-align: right;
    color: #ffffff !important;
}}
.company-row {{
    display: table;
    width: 100%;
}}
.logo-cell {{
    display: table-cell;
    width: 70px;
    vertical-align: middle;
}}
.logo-box {{
    background-color: #ffffff !important;
    width: 55px;
    height: 55px;
    border-radius: 8px;
    display: table;
    text-align: center;
    box-shadow: 0 4px 12px rgba(0,0,0,0.12);
    overflow: hidden;
}}
.logo-box-inner {{
    display: table-cell;
    vertical-align: middle;
    padding: 6px;
}}
.logo-box img {{
    max-width: 43px;
    max-height: 43px;
    display: inline-block;
}}
.company-info {{
    display: table-cell;
    vertical-align: middle;
    color: #ffffff !important;
    max-width: 390px;
}}
.company-name {{
    font-family: "Audiowide", "Helvetica Neue", Arial, sans-serif !important;
    font-size: 20px;
    font-weight: 400;
    margin-bottom: 5px;
    color: #ffffff !important;
    letter-spacing: 1.5px;
    line-height: 1.1;
}}
.company-address {{
    font-size: 7.5px;
    line-height: 1.6;
    color: #ffffff !important;
    opacity: 0.95;
}}
.company-address div {{
    color: #ffffff !important;
    margin: 1px 0;
}}
.doc-type {{
    font-family: "Audiowide", "Helvetica Neue", Arial, sans-serif !important;
    font-size: 22px;
    font-weight: 400;
    letter-spacing: 1.3px;
    margin-bottom: 4px;
    color: #ffffff !important;
    text-transform: uppercase;
    line-height: 1.1;
}}
.doc-number {{
    font-size: 10px;
    opacity: 0.95;
    font-weight: 600;
    letter-spacing: 0.5px;
    color: #ffffff !important;
}}
.company-gstin {{
    margin-top: 5px;
    font-size: 8px;
    font-weight: 700;
    letter-spacing: 0.4px;
    color: #ffffff !important;
    opacity: 0.95;
}}
.copy-badge {{
    display: inline-block;
    margin-top: 4px;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(255,255,255,0.2);
    font-size: 7px;
    font-weight: 700;
    letter-spacing: 0.6px;
    text-transform: uppercase;
    color: #ffffff !important;
}}
.content {{
    padding: 16px 28px 10px 28px;
    background: #ffffff;
}}
.top-info, .summary, .bottom {{
    display: table;
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    margin-bottom: 18px;
}}
.bill-to-card, .dates-card, .payment-card, .totals-card, .terms-card, .qr-card {{
    border-radius: 10px;
}}
.bill-to-card {{
    display: table-cell;
    width: 64%;
    background: #ffffff;
    border: 2px solid #e2e8f0;
    padding: 13px;
    position: relative;
    vertical-align: top;
    border-left: 4px solid {t["primary"]};
}}
.bill-split {{
    display: table;
    width: 100%;
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 0;
}}
.bill-pane {{
    display: table-cell;
    width: 50%;
    vertical-align: top;
    padding-right: 14px;
}}
.ship-pane {{
    display: table-cell;
    width: 50%;
    vertical-align: top;
    padding-left: 14px;
    border-left: 1px solid #e2e8f0;
}}
.top-gap, .summary-gap, .bottom-gap {{
    display: table-cell;
    width: 22px;
    min-width: 22px;
}}
.dates-card {{
    display: table-cell;
    width: 36%;
    background: #f8fafc;
    border: 2px solid #e2e8f0;
    padding: 13px;
    vertical-align: top;
}}
.card-title {{
    font-size: 9px;
    font-weight: 800;
    color: {t["primary"]};
    text-transform: uppercase;
    letter-spacing: 0.8px;
    margin-bottom: 10px;
}}
.bill-to-content {{
    font-size: 8px;
    line-height: 1.7;
    color: #475569;
}}
.bill-to-content strong {{
    color: #0f172a;
    font-weight: 700;
    display: block;
    font-size: 9px;
    margin-bottom: 3px;
}}
.date-row {{
    display: table;
    width: 100%;
    padding: 4px 0;
    font-size: 7.5px;
    border-bottom: 1px solid #e2e8f0;
}}
.date-row:last-child {{
    border-bottom: none;
}}
.date-label {{
    display: table-cell;
    color: #64748b;
    font-weight: 600;
    width: 45%;
}}
.date-value {{
    display: table-cell;
    color: #0f172a;
    font-weight: 700;
    text-align: right;
    width: 55%;
    word-break: break-word;
}}
.section-header {{
    font-size: 10px;
    font-weight: 800;
    color: #0f172a;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-bottom: 8px;
    display: table;
    width: 100%;
}}
.section-header-mark {{
    display: table-cell;
    width: 10px;
    vertical-align: middle;
}}
.section-header-mark span {{
    display: inline-block;
    width: 3px;
    height: 14px;
    background-color: {t["primary"]};
    background: {t["mark_grad"]};
    border-radius: 2px;
}}
.section-header-text {{
    display: table-cell;
    vertical-align: middle;
    padding-left: 6px;
}}
.items-section {{
    margin-bottom: 18px;
}}
.table-wrapper {{
    border-radius: 10px;
    overflow: hidden;
    box-shadow: 0 2px 8px rgba(0,0,0,0.06);
    border: 1px solid #e2e8f0;
    page-break-inside: auto;
}}
.items-table {{
    width: 100%;
    border-collapse: collapse;
    background: #ffffff;
}}
.items-table thead {{
    background-color: {t["primary_dark"]} !important;
    background: {t["table_grad"]} !important;
    display: table-header-group;
}}
.items-table thead th {{
    padding: 10px 9px;
    font-size: 8px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #ffffff !important;
    text-align: left;
    background: transparent !important;
}}
.items-table tbody tr {{
    border-bottom: 1px solid #e2e8f0;
    page-break-inside: avoid;
}}
.items-table tbody tr:nth-child(even) {{
    background: #f8fafc;
}}
.serial-line {{
    margin-top: 4px;
    font-size: 7px;
    color: #475569;
    font-weight: 600;
}}
.items-table tbody tr:last-child {{
    border-bottom: none;
}}
.items-table tbody td {{
    padding: 10px 9px;
    font-size: 8px;
    color: #475569;
    vertical-align: top;
}}
.item-num {{
    font-weight: 800;
    color: {t["primary"]};
    font-size: 9px;
}}
.item-name {{
    font-weight: 700;
    color: #0f172a;
    font-size: 9px;
    margin-bottom: 2px;
}}
.item-description {{
    position: relative;
    margin-top: 8px;
    margin-left: 0;
    padding: 6px 0 6px 18px;
    font-size: 8px;
    line-height: 1.55;
    color: #111827;
    font-weight: 400;
    background: transparent;
}}
.item-description:before {{
    content: "";
    position: absolute;
    left: 0;
    top: 4px;
    bottom: 4px;
    width: 4px;
    background: #e6f1f2;
    border-radius: 999px;
}}
.item-description p {{ margin: 0 0 4px 0; }}
.item-description p:last-child {{ margin-bottom: 0; }}
.item-description ul, .item-description ol {{ margin: 4px 0 4px 14px; padding-left: 8px; }}
.item-description li {{ margin-bottom: 2px; }}
.text-right {{ text-align: right !important; font-weight: 600; }}
.text-center {{ text-align: center !important; }}
.qty-inline {{ white-space: nowrap; text-align: right !important; font-weight: 600; }}
.qty-uom {{ font-size: 7px; color: #64748b; margin-left: 3px; }}
.amount-val {{ font-weight: 800; color: #0f172a; font-size: 9px; }}
.hsn-box {{
    display: inline-block;
    background: #f8fafc;
    color: #1f2937;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 4px;
    border: 1px solid #e2e8f0;
    font-size: 7.5px;
}}
.payment-card, .totals-card {{
    display: table-cell;
    width: 50%;
    background: #ffffff;
    border: 2px solid #e2e8f0;
    padding: 13px;
    vertical-align: top;
}}
.summary-title {{
    font-size: 10px;
    font-weight: 800;
    color: {t["primary"]};
    text-transform: uppercase;
    letter-spacing: 0.8px;
    margin-bottom: 12px;
    padding-bottom: 8px;
    border-bottom: 2px solid {t["soft_bg_2"]};
}}
.bank-box {{
    padding: 12px;
    background-color: {t["soft_bg_2"]};
    background: linear-gradient(135deg, {t["soft_bg"]} 0%, {t["soft_bg_2"]} 100%);
    border-radius: 8px;
    border: 2px solid {t["soft_border"]};
}}
.bank-title {{
    font-size: 8px;
    font-weight: 800;
    color: {t["dark_text"]};
    margin-bottom: 8px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
}}
.bank-row {{
    display: table;
    width: 100%;
    padding: 3px 0;
    font-size: 7.5px;
}}
.bank-label {{
    display: table-cell;
    width: 42%;
    color: #64748b;
    font-weight: 600;
}}
.bank-value {{
    display: table-cell;
    width: 58%;
    text-align: right;
    color: #0f172a;
    font-weight: 800;
    word-break: break-word;
}}
.total-line {{
    display: table;
    width: 100%;
    padding: 7px 0;
    font-size: 8px;
    border-bottom: 1px solid #e2e8f0;
}}
.total-line:last-child {{ border-bottom: none; }}
.total-label {{
    display: table-cell;
    width: 60%;
    color: #475569;
    font-weight: 600;
}}
.total-value {{
    display: table-cell;
    width: 40%;
    text-align: right;
    font-weight: 700;
    color: #0f172a;
}}
.subtotal-highlight {{
    background: #f1f5f9;
    margin: 0 -13px;
    padding: 8px 13px;
    font-weight: 700;
}}
.additional-discount-highlight, .after-discount-highlight {{
    background: {t["soft_bg"]};
    margin: 0 -13px;
    padding: 8px 13px;
    border-left: 3px solid {t["primary"]};
}}
.after-discount-highlight {{ margin: 0 -13px 4px -13px; }}
.additional-discount-highlight .total-label,
.additional-discount-highlight .total-value,
.after-discount-highlight .total-label,
.after-discount-highlight .total-value {{
    font-weight: 800;
    color: {t["dark_text"]};
}}
.tax-highlight {{
    background: #fff7ed;
    margin: 0 -13px;
    padding: 8px 13px;
    border-left: 3px solid #f97316;
}}
.tax-highlight .total-label, .tax-highlight .total-value {{
    font-weight: 800;
    color: #c2410c;
}}
.invoice-total-highlight {{
    background: #f0fdf4;
    margin: 0 -13px 4px -13px;
    padding: 9px 13px;
    border-left: 3px solid #16a34a;
    border-top: 1px solid #bbf7d0;
}}
.invoice-total-highlight .total-label, .invoice-total-highlight .total-value {{
    font-weight: 900;
    color: #166534;
}}
.advance-highlight {{
    background: #e0f2fe;
    margin: 0 -13px;
    padding: 8px 13px;
    border-left: 3px solid #0ea5e9;
}}
.advance-highlight .total-label, .advance-highlight .total-value {{
    font-weight: 800;
    color: #0369a1;
}}
.balance-line {{
    background-color: #fde68a;
    background: linear-gradient(135deg, #fef3c7 0%, #fde68a 100%);
    padding: 10px 12px;
    border-radius: 8px;
    margin-top: 8px;
    font-size: 10px;
    font-weight: 900;
    border: 2px solid #fbbf24;
}}
.balance-line .total-label {{ font-weight: 900; color: #0f172a; }}
.balance-line .total-value {{ font-size: 14px; font-weight: 900; color: #0f172a; }}
.payment-status-paid {{
    display: table;
    width: 100%;
    margin-top: 10px;
    padding: 11px 12px;
    background-color: #dcfce7 !important;
    background: linear-gradient(135deg, #ecfdf5 0%, #bbf7d0 100%) !important;
    border: 2px solid #22c55e;
    border-radius: 8px;
    page-break-inside: avoid;
}}
.payment-status-label {{
    display: table-cell;
    width: 60%;
    vertical-align: middle;
    font-size: 9px;
    font-weight: 800;
    color: #14532d;
}}
.payment-status-value {{
    display: table-cell;
    width: 40%;
    vertical-align: middle;
    text-align: right;
    font-size: 15px;
    line-height: 1;
    font-weight: 900;
    letter-spacing: 0.8px;
    color: #15803d;
}}
.amount-words {{
    margin-top: 10px;
    padding: 8px 10px;
    background: #fef3c7;
    border-left: 3px solid #f59e0b;
    border-radius: 6px;
    font-size: 7.5px;
    font-style: italic;
    color: #475569;
}}
.terms-card {{
    display: table-cell;
    background-color: #fef3c7;
    background: linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%);
    border: 2px solid #fde68a;
    padding: 11px;
    vertical-align: top;
}}
.terms-card.has-qr {{ width: 66%; }}
.terms-card.full-width {{ width: 100%; }}
.qr-card {{
    display: table-cell;
    width: 34%;
    background: #ffffff;
    border: 2px solid #e2e8f0;
    padding: 11px;
    text-align: center;
    vertical-align: top;
}}
.terms-body {{
    font-size: 7.5px;
    line-height: 1.65;
    color: #475569;
}}
.terms-body p {{ margin: 0 0 5px 0; }}
.terms-body ul, .terms-body ol {{ margin: 4px 0 4px 16px; padding-left: 10px; }}
.terms-body li {{ margin-bottom: 3px; }}
.no-terms {{ font-size: 7.5px; color: #94a3b8; font-style: italic; }}
.qr-title {{
    font-size: 8px;
    font-weight: 800;
    color: {t["primary"]};
    margin-bottom: 6px;
    text-transform: uppercase;
    letter-spacing: 0.8px;
}}
.qr-box {{
    display: inline-block;
    padding: 8px;
    background: #ffffff;
    border: 2px solid {t["primary"]};
    border-radius: 8px;
    box-shadow: 0 2px 8px {t["qr_shadow"]};
}}
.qr-box img {{ display: block; width: 72px; height: 72px; }}
.qr-info {{ margin-top: 6px; font-size: 7px; color: #475569; }}
.qr-amount {{ font-weight: 900; color: #0f172a; font-size: 8.5px; margin: 4px 0; }}
.thank-you {{
    text-align: center;
    padding: 12px;
    background-color: {t["soft_bg_2"]};
    background: linear-gradient(135deg, {t["soft_bg"]} 0%, {t["soft_bg_2"]} 100%);
    border-radius: 8px;
    margin-bottom: 14px;
    border: 2px solid {t["soft_border"]};
}}
.thank-text {{
    font-size: 10px;
    font-weight: 800;
    color: {t["primary"]};
    letter-spacing: 0.5px;
    margin-bottom: 3px;
}}
.thank-sub {{ font-size: 7px; color: #475569; }}
.footer {{
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    display: table;
    width: 100%;
    padding: 12px 28px 14px 28px;
    background: #f8fafc;
    border-top: 2px solid #e2e8f0;
    font-size: 7.5px;
    color: #64748b;
    min-height: 70px;
}}
.footer-left {{
    display: table-cell;
    width: 68%;
    vertical-align: middle;
}}
.footer-left strong {{ color: #0f172a; }}
.footer-right {{
    display: table-cell;
    width: 32%;
    vertical-align: bottom;
    text-align: center;
    border-left: 1px solid #e2e8f0;
    padding-left: 16px;
}}
.sig-img {{
    max-height: 28px;
    max-width: 120px;
    display: block;
    margin: 0 auto 4px auto;
}}
.authorized-line {{
    width: 150px;
    border-top: 2px solid #0f172a;
    margin: 24px auto 0 auto;
    padding-top: 6px;
    font-size: 7px;
    font-weight: 800;
    color: #475569;
    text-transform: uppercase;
    letter-spacing: 0.5px;
}}
.authorized-line.with-sig {{ margin-top: 4px; }}
.page-break-avoid {{ page-break-inside: avoid; }}
.summary, .bottom, .thank-you {{ page-break-inside: avoid; }}
</style>
"""


def build_glytetech_invoice_html(
    invoice: Invoice,
    products: list[Product],
    invoice_bank_accounts: list[CompanyAccount] | None = None,
    active_company: CompanyProfile | None = None,
    template_id: str = "glytetech_innovations",
    copy_label: str = "Original",
    settlement: dict[str, float] | None = None,
    paper: str = "a4",
    serials: dict[int, list[str]] | None = None,
) -> str:
    accent = getattr(active_company, "pdf_accent_color", None) if active_company else None
    t = _theme_tokens(template_id, accent)
    currency = resolve_currency_code(
        getattr(invoice, "company_currency_code", None)
        or getattr(invoice, "currency_code", None)
        or (getattr(active_company, "currency_code", None) if active_company else None)
    )
    cur_sym = _currency_symbol(currency)
    product_map = {p.id: p for p in products}

    company_name = getattr(invoice, "company_name", None) or (active_company.name if active_company else "GlyteTech")
    company_address = getattr(invoice, "company_address", None) or (active_company.address if active_company else "")
    company_phone = getattr(invoice, "company_phone", None) or (active_company.phone_number if active_company else "")
    company_email = getattr(invoice, "company_email", None) or (active_company.email if active_company else "")
    company_website = getattr(invoice, "company_website", None) or (active_company.website if active_company else "")
    company_gstin = getattr(invoice, "company_gst", None) or (active_company.gst if active_company else "")
    company_cin = getattr(active_company, "cin", None) or ""

    logo_data = getattr(invoice, "company_logo_data", None) or (active_company.logo_data if active_company else None)
    logo_mime = getattr(invoice, "company_logo_mime_type", None) or (active_company.logo_mime_type if active_company else None)
    logo_uri = f"data:{logo_mime};base64,{logo_data}" if logo_data and logo_mime else ""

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

    custom_cfg = (
        active_company.pdf_custom_config
        if template_id == "custom" and active_company and isinstance(getattr(active_company, "pdf_custom_config", None), dict)
        else {}
    )
    custom_show_logo = bool(custom_cfg.get("show_logo", True))
    custom_show_gstin = bool(custom_cfg.get("show_gstin", True))
    custom_show_hsn = bool(custom_cfg.get("show_hsn", True))
    custom_show_sig = bool(custom_cfg.get("show_signature", True))
    custom_footer = (custom_cfg.get("footer") or "").strip()
    custom_footer = str(custom_cfg.get("footer") or "").strip() or "Thank you for your business!"
    if template_id == "custom" and custom_cfg.get("title"):
        doc_title = str(custom_cfg["title"]).upper()

    invoice_no = getattr(invoice, "invoice_number", None) or f"INV-{invoice.id}"
    posting_date = _fmt_date(getattr(invoice, "invoice_date", None))
    due_date = _fmt_date(getattr(invoice, "due_date", None))
    place_of_supply = getattr(invoice, "place_of_supply", None) or ""
    supplier_invoice_number = getattr(invoice, "supplier_invoice_number", None) or ""
    party_label = "SUPPLIER" if voucher_type == "purchase" else "BILL TO"
    ledger_obj = getattr(invoice, "ledger", None)
    party_name = (
        getattr(invoice, "ledger_name", None)
        or (getattr(ledger_obj, "name", None) if ledger_obj else None)
        or getattr(invoice, "customer_name", None)
        or "Walk-in Customer"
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
    party_email = (
        (getattr(ledger_obj, "email", None) if ledger_obj else None)
        or getattr(invoice, "customer_email", None)
        or ""
    )
    party_gstin = (
        getattr(invoice, "ledger_gst", None)
        or (getattr(ledger_obj, "gst", None) if ledger_obj else None)
        or getattr(invoice, "customer_gst", None)
        or ""
    )

    ship_name = getattr(invoice, "shipping_address_label", None) or getattr(invoice, "shipping_name", None) or ""
    ship_address = getattr(invoice, "shipping_address", None) or ""
    ship_phone = getattr(invoice, "shipping_phone", None) or ""
    has_shipping = bool(ship_address or ship_name)

    # Bank & UPI
    primary_bank = invoice_bank_accounts[0] if invoice_bank_accounts else None
    bank_name = getattr(primary_bank, "bank_name", None) or (getattr(active_company, "bank_name", None) if active_company else None) or "—"
    bank_account_no = getattr(primary_bank, "account_number", None) or (getattr(active_company, "account_number", None) if active_company else None) or "—"
    bank_ifsc = getattr(primary_bank, "ifsc_code", None) or (getattr(active_company, "ifsc_code", None) if active_company else None) or "—"
    bank_holder_name = getattr(primary_bank, "account_name", None) or getattr(primary_bank, "account_holder_name", None) or (getattr(active_company, "account_name", None) if active_company else None) or company_name
    upi_id = (
        getattr(primary_bank, "upi_vpa", None)
        or getattr(primary_bank, "upi_id", None)
        or (getattr(active_company, "upi_vpa", None) or getattr(active_company, "upi_id", None) if active_company else None)
        or ""
    )

    has_hsn = any(
        bool(
            (getattr(it, "hsn_code", None)
             or getattr(it, "hsn_sac", None)
             or (getattr(product_map.get(it.product_id), "hsn_sac", None) or getattr(product_map.get(it.product_id), "hsn_code", None) if product_map.get(it.product_id) else None)
             or "").strip()
        )
        for it in (invoice.items or [])
    )
    show_hsn_col = has_hsn and custom_show_hsn

    # Line items & totals
    tax_inclusive = bool(getattr(invoice, "tax_inclusive", False))
    rows_html = []
    subtotal = 0.0
    total_cgst = 0.0
    total_sgst = 0.0
    total_igst = 0.0
    for idx, item in enumerate(invoice.items or [], start=1):
        prod = product_map.get(item.product_id)
        item_name = (prod.name if prod else None) or getattr(item, "product_name", None) or f"Item #{item.product_id}"
        hsn_code = getattr(item, "hsn_code", None) or getattr(item, "hsn_sac", None) or (getattr(prod, "hsn_sac", None) or getattr(prod, "hsn_code", None) if prod else None) or "—"
        desc_raw = getattr(item, "description", None) or (getattr(prod, "description", None) if prod else "") or ""
        desc_html = _safe_rich_html(desc_raw)
        qty = float(getattr(item, "quantity", 0) or 0)
        uom = _pdf_display_unit(getattr(item, "unit", None) or (getattr(prod, "unit", None) if prod else None)) or ""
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
        taxable_amt = float(getattr(item, "taxable_amount", 0) or 0)
        bill_disc_share = float(getattr(item, "bill_discount_amount", 0) or 0)
        if tax_inclusive and taxable_amt > 0:
            line_gross = round(taxable_amt + bill_disc_share, 2)
            rate = round(line_gross / qty, 2) if qty > 0 else line_gross
        else:
            line_gross = rate * qty
            if line_gross <= 0 and taxable_amt > 0:
                line_gross = taxable_amt
                rate = (line_gross / qty) if qty > 0 else line_gross
        subtotal += line_gross
        total_cgst += float(getattr(item, "cgst_amount", 0) or 0)
        total_sgst += float(getattr(item, "sgst_amount", 0) or 0)
        total_igst += float(getattr(item, "igst_amount", 0) or 0)

        qty_str = f"{qty:g}"
        item_serials = serials.get(item.id, []) if serials and getattr(item, "id", None) else []
        serial_block = f'<div class="serial-line">S/N: {_e(", ".join(item_serials))}</div>' if item_serials else ""
        desc_block = f'<div class="item-description">{desc_html}</div>' if desc_html else ""
        uom_span = f'<span class="qty-uom">{_e(uom)}</span>' if uom else ""
        rows_html.append(
            f"""
            <tr>
                <td class="item-num">{idx}</td>
                <td>
                    <div class="item-name">{_e(item_name)}</div>
                    {serial_block}
                    {desc_block}
                </td>
                {f'<td class="text-center"><span class="hsn-box">{_e(hsn_code)}</span></td>' if show_hsn_col else ''}
                <td class="qty-inline">{qty_str}{uom_span}</td>
                <td class="text-right">{_fmt_currency(rate, currency)}</td>
                <td class="text-right amount-val">{_fmt_currency(line_gross, currency)}</td>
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
        if disc_val > 0 and disc_type == "percentage":
            discount_amount = round(subtotal * disc_val / 100.0, 2)
        else:
            discount_amount = disc_val

    taxable_after_discount = max(0.0, subtotal - discount_amount)
    tax_total = total_cgst + total_sgst + total_igst
    if tax_total <= 0:
        tax_total = float(
            getattr(invoice, "total_tax_amount", None)
            if getattr(invoice, "total_tax_amount", None) is not None
            else getattr(invoice, "tax_amount", 0)
            or 0
        )
    invoice_total = float(getattr(invoice, "total_amount", 0) or (taxable_after_discount + tax_total))

    paid_amount = 0.0
    if settlement:
        paid_amount = float(
            settlement.get("paid_amount")
            if settlement.get("paid_amount") is not None
            else settlement.get("settled_amount", 0)
            or 0
        )
    elif getattr(invoice, "paid_amount", None) is not None:
        paid_amount = float(getattr(invoice, "paid_amount", 0) or 0)
    if getattr(invoice, "status", None) == "paid" and paid_amount <= 0:
        paid_amount = invoice_total
    if settlement and settlement.get("remaining_amount") is not None:
        amount_due = max(0.0, float(settlement.get("remaining_amount") or 0))
    else:
        amount_due = max(0.0, invoice_total - paid_amount)
    is_fully_paid = invoice_total > 0 and amount_due <= 0.005

    raw_status = (getattr(invoice, "status", None) or "").lower()
    if raw_status == "cancelled":
        status_display = "Cancelled"
    elif is_fully_paid:
        status_display = "Paid"
    elif paid_amount > 0:
        status_display = "Partially Paid"
    else:
        status_display = "Unpaid"

    show_qr = bool(upi_id and amount_due > 0 and voucher_type != "purchase")
    qr_uri = ""
    if show_qr:
        upi_link = f"upi://pay?pa={upi_id}&pn={company_name}&am={amount_due:.2f}&cu={currency}&tn=Invoice%20No.%20{invoice_no}"
        qr_uri = _qr_data_uri(upi_link)
        if not qr_uri:
            show_qr = False

    terms_raw = (
        getattr(invoice, "company_terms_text", None)
        or getattr(invoice, "notes", None)
        or getattr(invoice, "reference_notes", None)
        or (
            (getattr(active_company, "terms_text", None) or getattr(active_company, "additional_company_info", None))
            if active_company
            else None
        )
        or ""
    )
    terms_html = _safe_rich_html(terms_raw)

    # Tax lines HTML
    tax_lines_html = []
    if total_cgst > 0:
        tax_lines_html.append(
            f'<div class="total-line tax-highlight"><span class="total-label">CGST</span><span class="total-value">+ {_fmt_currency(total_cgst, currency)}</span></div>'
        )
    if total_sgst > 0:
        tax_lines_html.append(
            f'<div class="total-line tax-highlight"><span class="total-label">SGST</span><span class="total-value">+ {_fmt_currency(total_sgst, currency)}</span></div>'
        )
    if total_igst > 0:
        tax_lines_html.append(
            f'<div class="total-line tax-highlight"><span class="total-label">IGST</span><span class="total-value">+ {_fmt_currency(total_igst, currency)}</span></div>'
        )
    if not tax_lines_html and tax_total > 0:
        tax_lines_html.append(
            f'<div class="total-line tax-highlight"><span class="total-label">GST / Tax</span><span class="total-value">+ {_fmt_currency(tax_total, currency)}</span></div>'
        )

    has_tax = len(tax_lines_html) > 0
    round_off_val = round(invoice_total - (taxable_after_discount + tax_total), 2)
    round_off_row = (
        f'<div class="total-line"><span class="total-label">Round Off</span><span class="total-value">{"+" if round_off_val > 0 else "-"}{_fmt_currency(abs(round_off_val), currency)}</span></div>'
        if abs(round_off_val) >= 0.005
        else ""
    )
    amount_words = _amount_in_words_indian(amount_due if not is_fully_paid else invoice_total, currency)

    logo_block = (
        f'<div class="logo-cell"><div class="logo-box"><div class="logo-box-inner"><img src="{logo_uri}" alt="Logo"></div></div></div>'
        if logo_uri and custom_show_logo
        else ""
    )
    copy_badge = f'<div class="copy-badge">{_e(copy_label)}</div>' if copy_label else ""
    contact_line = " | ".join(x for x in [_e(company_email), _e(company_website)] if x)

    bill_details = [f"<strong>{_e(party_name)}</strong>"]
    if party_address:
        bill_details.append(_e(party_address).replace("\n", "<br>"))
    if party_phone:
        bill_details.append(f'<strong style="display:inline;font-size:8px;">Mobile:</strong> {_e(party_phone)}')
    if party_email:
        bill_details.append(f'<strong style="display:inline;font-size:8px;">Email:</strong> {_e(party_email)}')
    if party_gstin:
        bill_details.append(f'<strong style="display:inline;font-size:8px;">GSTIN:</strong> {_e(party_gstin)}')
    bill_html = "<br>".join(bill_details)

    if has_shipping:
        ship_details = []
        if ship_name:
            ship_details.append(f"<strong>{_e(ship_name)}</strong>")
        if ship_address:
            ship_details.append(_e(ship_address).replace("\n", "<br>"))
        if ship_phone:
            ship_details.append(f'<strong style="display:inline;font-size:8px;">Mobile:</strong> {_e(ship_phone)}')
        ship_html = "<br>".join(ship_details)
        party_card_inner = f"""
        <div class="bill-split">
            <div class="bill-pane">
                <div class="card-title">{_e(party_label)}</div>
                <div class="bill-to-content">{bill_html}</div>
            </div>
            <div class="ship-pane">
                <div class="card-title">SHIPPING ADDRESS</div>
                <div class="bill-to-content">{ship_html}</div>
            </div>
        </div>
        """
    else:
        party_card_inner = f"""
        <div class="card-title">{_e(party_label)}</div>
        <div class="bill-to-content">{bill_html}</div>
        """

    discount_row = (
        f'<div class="total-line additional-discount-highlight"><span class="total-label">Additional Discount</span><span class="total-value">- {_fmt_currency(discount_amount, currency)}</span></div>'
        if discount_amount > 0
        else ""
    )
    invoice_total_row = (
        f'<div class="total-line invoice-total-highlight"><span class="total-label">Invoice Total</span><span class="total-value">{_fmt_currency(invoice_total, currency)}</span></div>'
        if (has_tax or discount_amount > 0 or paid_amount > 0)
        else ""
    )
    partial_row = (
        f'<div class="total-line advance-highlight"><span class="total-label">Partial Payment</span><span class="total-value">- {_fmt_currency(paid_amount, currency)}</span></div>'
        if paid_amount > 0 and not is_fully_paid
        else ""
    )
    due_or_paid_block = (
        '<div class="payment-status-paid"><span class="payment-status-label">Payment Status</span><span class="payment-status-value">PAID</span></div>'
        if is_fully_paid
        else f'<div class="total-line balance-line"><span class="total-label">Amount Due</span><span class="total-value">{_fmt_currency(amount_due, currency)}</span></div>'
    )

    qr_block = (
        f"""
        <div class="bottom-gap"></div>
        <div class="qr-card">
            <div class="qr-title">Scan to Pay</div>
            <div class="qr-box"><img src="{qr_uri}" alt="UPI QR"></div>
            <div class="qr-info">
                <div class="qr-amount">{_fmt_currency(amount_due, currency)}</div>
                <div>UPI: <strong>{_e(upi_id)}</strong></div>
            </div>
        </div>
        """
        if show_qr
        else ""
    )

    sig_block = (
        (
            f'<img class="sig-img" src="{sig_uri}" alt="Signature"><div class="authorized-line with-sig">Authorized Signatory</div>'
            if sig_uri
            else '<div class="authorized-line">Authorized Signatory</div>'
        )
        if custom_show_sig
        else ""
    )

    return f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>{_e(doc_title)} - {_e(invoice_no)}</title>
{_shared_css(t, paper)}
</head>
<body>
<div class="invoice-container">
    <div class="header-section">
        <div class="header-bg-circle"></div>
        <div class="header-content">
            <div class="company-section">
                <div class="company-row">
                    {logo_block}
                    <div class="company-info">
                        <div class="company-name">{_e(company_name)}</div>
                        <div class="company-address">
                            {f'<div>{_e(company_address)}</div>' if company_address else ''}
                            {f'<div>{_e(company_phone)}</div>' if company_phone else ''}
                            {f'<div>{contact_line}</div>' if contact_line else ''}
                        </div>
                    </div>
                </div>
            </div>
            <div class="doc-section">
                <div class="doc-type">{_e(doc_title)}</div>
                <div class="doc-number">{_e(invoice_no)}</div>
                {f'<div class="company-gstin">GST No. {_e(company_gstin)}</div>' if company_gstin and custom_show_gstin else ''}
                {f'<div class="company-gstin">CIN: {_e(company_cin)}</div>' if company_cin else ''}
                {copy_badge}
            </div>
        </div>
    </div>

    <div class="content">
        <div class="top-info page-break-avoid">
            <div class="bill-to-card">
                {party_card_inner}
            </div>
            <div class="top-gap"></div>
            <div class="dates-card">
                <div class="date-row"><span class="date-label">Invoice Date</span><span class="date-value">{_e(posting_date)}</span></div>
                {f'<div class="date-row"><span class="date-label">Supplier Bill #</span><span class="date-value">{_e(supplier_invoice_number)}</span></div>' if supplier_invoice_number else ''}
                {f'<div class="date-row"><span class="date-label">Due Date</span><span class="date-value">{_e(due_date)}</span></div>' if due_date else ''}
                <div class="date-row"><span class="date-label">Status</span><span class="date-value">{_e(status_display)}</span></div>
                <div class="date-row"><span class="date-label">Currency</span><span class="date-value">{_e(currency)} ({_e(cur_sym.strip())})</span></div>
                {f'<div class="date-row"><span class="date-label">Place of Supply</span><span class="date-value">{_e(place_of_supply)}</span></div>' if place_of_supply else ''}
            </div>
        </div>

        <div class="items-section">
            <div class="section-header">
                <div class="section-header-mark"><span></span></div>
                <div class="section-header-text">ITEMS &amp; SERVICES</div>
            </div>
            <div class="table-wrapper">
                <table class="items-table">
                    <thead>
                        <tr>
                            <th style="width: 3%;">#</th>
                            <th style="width: {'50%' if show_hsn_col else '59%'};">Product</th>
                            {'<th style="width: 9%; text-align: center;">HSN/SAC</th>' if show_hsn_col else ''}
                            <th style="width: 10%; text-align: right;">Quantity</th>
                            <th style="width: 13%; text-align: right;">Unit Price</th>
                            <th style="width: 15%; text-align: right;">Subtotal</th>
                        </tr>
                    </thead>
                    <tbody>
                        {''.join(rows_html)}
                    </tbody>
                </table>
            </div>
        </div>

        <div class="summary page-break-avoid">
            <div class="payment-card">
                <div class="summary-title">PAYMENT INFO</div>
                <div class="bank-box">
                    <div class="bank-title">Bank Details</div>
                    <div class="bank-row"><span class="bank-label">Bank Name</span><span class="bank-value">{_e(bank_name)}</span></div>
                    <div class="bank-row"><span class="bank-label">Account Number</span><span class="bank-value">{_e(bank_account_no)}</span></div>
                    <div class="bank-row"><span class="bank-label">IFSC Code</span><span class="bank-value">{_e(bank_ifsc)}</span></div>
                    <div class="bank-row"><span class="bank-label">Account Name</span><span class="bank-value">{_e(bank_holder_name)}</span></div>
                    {f'<div class="bank-row"><span class="bank-label">UPI ID</span><span class="bank-value">{_e(upi_id)}</span></div>' if upi_id else ''}
                </div>
                {f'<div class="amount-words"><strong>In Words:</strong> {_e(amount_words)}</div>' if amount_words else ''}
            </div>

            <div class="summary-gap"></div>

            <div class="totals-card">
                <div class="summary-title">SUMMARY</div>
                <div class="total-line subtotal-highlight">
                    <span class="total-label">Subtotal</span>
                    <span class="total-value">{_fmt_currency(subtotal, currency)}</span>
                </div>
                {discount_row}
                {''.join(tax_lines_html)}
                {round_off_row}
                {invoice_total_row}
                {partial_row}
                {due_or_paid_block}
            </div>
        </div>

        <div class="bottom page-break-avoid">
            <div class="terms-card {'has-qr' if show_qr else 'full-width'}">
                <div class="summary-title">TERMS &amp; CONDITIONS</div>
                {f'<div class="terms-body">{terms_html}</div>' if terms_html else '<div class="terms-body no-terms">No terms and conditions specified.</div>'}
            </div>
            {qr_block}
        </div>

        {f'<div class="thank-you page-break-avoid"><div class="thank-text">{_e(custom_footer)}</div></div>' if custom_footer else ''}
    </div>

    <div class="footer">
        <div class="footer-left">
            <strong>Need Help?</strong>
            {f'&nbsp; Call {_e(company_phone)}' if company_phone else ''}
            {f'&nbsp; | &nbsp; Email {_e(company_email)}' if company_email else ''}
            <br>
            <span style="font-size:6.5px;color:#64748b;font-style:italic;">This is a computer generated document.</span>
        </div>
        <div class="footer-right">
            {sig_block}
        </div>
    </div>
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
    date_label: str = "Date",
    due_date: str = "",
    due_label: str = "Valid Till",
) -> str:
    """ERPNext-exact HTML for Estimate, Sales Order, Purchase Order, Credit Note, Challan & Job Sheet."""
    accent = getattr(active_company, "pdf_accent_color", None) if active_company else None
    t = _theme_tokens(template_id, accent)
    custom_cfg = (
        active_company.pdf_custom_config
        if template_id == "custom" and active_company and isinstance(getattr(active_company, "pdf_custom_config", None), dict)
        else {}
    )
    custom_show_logo = bool(custom_cfg.get("show_logo", True))
    custom_show_gstin = bool(custom_cfg.get("show_gstin", True))
    custom_show_hsn = bool(custom_cfg.get("show_hsn", True))
    custom_show_sig = bool(custom_cfg.get("show_signature", True))
    custom_footer = (custom_cfg.get("footer") or "").strip()
    has_hsn = any(str(it.get("hsn") or "").strip() not in ("", "—", "-", "N/A") for it in items)
    show_hsn_col = has_hsn and custom_show_hsn
    cur_sym = _currency_symbol(currency)

    company_name = active_company.name if active_company else "GlyteTech"
    company_address = (active_company.address or "") if active_company else ""
    company_phone = (active_company.phone_number or "") if active_company else ""
    company_email = (active_company.email or "") if active_company else ""
    company_website = (active_company.website or "") if active_company else ""
    company_gstin = (active_company.gst or "") if active_company else ""
    company_cin = (getattr(active_company, "cin", None) or "") if active_company else ""

    logo_uri = (
        f"data:{active_company.logo_mime_type};base64,{active_company.logo_data}"
        if active_company and active_company.logo_data and active_company.logo_mime_type
        else ""
    )
    sig_uri = (
        f"data:{active_company.signature_mime_type};base64,{active_company.signature_data}"
        if active_company and active_company.signature_data and active_company.signature_mime_type
        else ""
    )

    bank_name = (getattr(active_company, "bank_name", None) or "") if active_company else ""
    bank_account_no = (getattr(active_company, "account_number", None) or "") if active_company else ""
    bank_ifsc = (getattr(active_company, "ifsc_code", None) or "") if active_company else ""
    upi_id = (getattr(active_company, "upi_id", None) or "") if active_company else ""

    rows_html = []
    for idx, it in enumerate(items, start=1):
        name = it.get("name") or "Item"
        desc = _safe_rich_html(it.get("description") or "")
        hsn = it.get("hsn") or "—"
        qty = float(it.get("qty") or 0)
        uom = it.get("uom") or ""
        rate = float(it.get("rate") or 0)
        amount = float(it.get("amount") or (qty * rate))
        desc_block = f'<div class="item-description">{desc}</div>' if desc else ""
        uom_span = f'<span class="qty-uom">{_e(uom)}</span>' if uom else ""
        hsn_td = f'<td class="text-center"><span class="hsn-box">{_e(hsn)}</span></td>' if show_hsn_col else ""
        rows_html.append(
            f"""
            <tr>
                <td class="item-num">{idx}</td>
                <td>
                    <div class="item-name">{_e(name)}</div>
                    {desc_block}
                </td>
                {hsn_td}
                <td class="qty-inline">{qty:g}{uom_span}</td>
                <td class="text-right">{_fmt_currency(rate, currency)}</td>
                <td class="text-right amount-val">{_fmt_currency(amount, currency)}</td>
            </tr>
            """
        )

    net_total = max(0.0, float(subtotal) - float(discount_amount))
    terms_html = _safe_rich_html(notes)
    amount_words = _amount_in_words_indian(float(total_amount), currency)

    logo_block = (
        f'<div class="logo-cell"><div class="logo-box"><div class="logo-box-inner"><img src="{logo_uri}" alt="Logo"></div></div></div>'
        if logo_uri and custom_show_logo
        else ""
    )
    contact_line = " | ".join(x for x in [_e(company_email), _e(company_website)] if x)

    bill_details = [f"<strong>{_e(party_name)}</strong>"]
    if party_address:
        bill_details.append(_e(party_address).replace("\n", "<br>"))
    if party_phone:
        bill_details.append(f'<strong style="display:inline;font-size:8px;">Mobile:</strong> {_e(party_phone)}')
    if party_gst:
        bill_details.append(f'<strong style="display:inline;font-size:8px;">GSTIN:</strong> {_e(party_gst)}')
    bill_html = "<br>".join(bill_details)

    discount_row = (
        f'<div class="total-line additional-discount-highlight"><span class="total-label">Discount</span><span class="total-value">- {_fmt_currency(discount_amount, currency)}</span></div>'
        if discount_amount > 0
        else ""
    )
    tax_row = (
        f'<div class="total-line tax-highlight"><span class="total-label">GST / Tax</span><span class="total-value">+ {_fmt_currency(tax_amount, currency)}</span></div>'
        if tax_amount > 0
        else ""
    )
    sig_block = (
        (
            f'<img class="sig-img" src="{sig_uri}" alt="Signature"><div class="authorized-line with-sig">Authorized Signatory</div>'
            if sig_uri
            else '<div class="authorized-line">Authorized Signatory</div>'
        )
        if custom_show_sig
        else ""
    )

    return f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>{_e(doc_title)} - {_e(doc_number)}</title>
{_shared_css(t, paper)}
</head>
<body>
<div class="invoice-container">
    <div class="header-section">
        <div class="header-bg-circle"></div>
        <div class="header-content">
            <div class="company-section">
                <div class="company-row">
                    {logo_block}
                    <div class="company-info">
                        <div class="company-name">{_e(company_name)}</div>
                        <div class="company-address">
                            {f'<div>{_e(company_address)}</div>' if company_address else ''}
                            {f'<div>{_e(company_phone)}</div>' if company_phone else ''}
                            {f'<div>{contact_line}</div>' if contact_line else ''}
                        </div>
                    </div>
                </div>
            </div>
            <div class="doc-section">
                <div class="doc-type">{_e(doc_title)}</div>
                <div class="doc-number">{_e(doc_number)}</div>
                {f'<div class="company-gstin">GST No. {_e(company_gstin)}</div>' if company_gstin and custom_show_gstin else ''}
                {f'<div class="company-gstin">CIN: {_e(company_cin)}</div>' if company_cin else ''}
            </div>
        </div>
    </div>

    <div class="content">
        <div class="top-info page-break-avoid">
            <div class="bill-to-card">
                <div class="card-title">{_e(party_label)}</div>
                <div class="bill-to-content">{bill_html}</div>
            </div>
            <div class="top-gap"></div>
            <div class="dates-card">
                <div class="date-row"><span class="date-label">{_e(date_label)}</span><span class="date-value">{_e(doc_date)}</span></div>
                {f'<div class="date-row"><span class="date-label">{_e(due_label)}</span><span class="date-value">{_e(due_date)}</span></div>' if due_date else ''}
                {f'<div class="date-row"><span class="date-label">Status</span><span class="date-value">{_e(status_label)}</span></div>' if status_label else ''}
                <div class="date-row"><span class="date-label">Currency</span><span class="date-value">{_e(currency)} ({_e(cur_sym.strip())})</span></div>
            </div>
        </div>

        <div class="items-section">
            <div class="section-header">
                <div class="section-header-mark"><span></span></div>
                <div class="section-header-text">ITEMS &amp; SERVICES</div>
            </div>
            <div class="table-wrapper">
                <table class="items-table">
                    <thead>
                        <tr>
                            <th style="width: 3%;">#</th>
                            <th style="width: {'50%' if show_hsn_col else '59%'};">Product</th>
                            {'<th style="width: 9%; text-align: center;">HSN/SAC</th>' if show_hsn_col else ''}
                            <th style="width: 10%; text-align: right;">Quantity</th>
                            <th style="width: 13%; text-align: right;">Unit Price</th>
                            <th style="width: 15%; text-align: right;">Subtotal</th>
                        </tr>
                    </thead>
                    <tbody>
                        {''.join(rows_html)}
                    </tbody>
                </table>
            </div>
        </div>

        <div class="summary page-break-avoid">
            <div class="payment-card">
                <div class="summary-title">PAYMENT INFO</div>
                <div class="bank-box">
                    <div class="bank-title">Bank Details</div>
                    <div class="bank-row"><span class="bank-label">Bank Name</span><span class="bank-value">{_e(bank_name or '—')}</span></div>
                    <div class="bank-row"><span class="bank-label">Account Number</span><span class="bank-value">{_e(bank_account_no or '—')}</span></div>
                    <div class="bank-row"><span class="bank-label">IFSC Code</span><span class="bank-value">{_e(bank_ifsc or '—')}</span></div>
                    <div class="bank-row"><span class="bank-label">Account Name</span><span class="bank-value">{_e(company_name)}</span></div>
                    {f'<div class="bank-row"><span class="bank-label">UPI ID</span><span class="bank-value">{_e(upi_id)}</span></div>' if upi_id else ''}
                </div>
                {f'<div class="amount-words"><strong>In Words:</strong> {_e(amount_words)}</div>' if amount_words else ''}
            </div>

            <div class="summary-gap"></div>

            <div class="totals-card">
                <div class="summary-title">SUMMARY</div>
                <div class="total-line subtotal-highlight">
                    <span class="total-label">Subtotal</span>
                    <span class="total-value">{_fmt_currency(subtotal, currency)}</span>
                </div>
                {discount_row}
                {tax_row}
                <div class="total-line balance-line">
                    <span class="total-label">Grand Total</span>
                    <span class="total-value">{_fmt_currency(total_amount, currency)}</span>
                </div>
            </div>
        </div>

        <div class="bottom page-break-avoid">
            <div class="terms-card full-width">
                <div class="summary-title">TERMS &amp; CONDITIONS / NOTES</div>
                {f'<div class="terms-body">{terms_html}</div>' if terms_html else '<div class="terms-body no-terms">No terms and conditions specified.</div>'}
            </div>
        </div>

        {f'<div class="thank-you page-break-avoid"><div class="thank-text">{_e(custom_footer)}</div></div>' if custom_footer else ''}
    </div>

    <div class="footer">
        <div class="footer-left">
            <strong>Need Help?</strong>
            {f'&nbsp; Call {_e(company_phone)}' if company_phone else ''}
            {f'&nbsp; | &nbsp; Email {_e(company_email)}' if company_email else ''}
            <br>
            <span style="font-size:6.5px;color:#64748b;font-style:italic;">This is a computer generated document.</span>
        </div>
        <div class="footer-right">
            {sig_block}
        </div>
    </div>
</div>
</body>
</html>"""
