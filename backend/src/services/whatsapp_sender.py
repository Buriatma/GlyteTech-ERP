"""Best-effort WhatsApp delivery helper via the multi-tenant Baileys gateway."""

from __future__ import annotations

import base64
import logging

import httpx

from src.core.config import settings

logger = logging.getLogger(__name__)


def normalize_whatsapp_phone(phone: str | None) -> str:
    if not phone:
        return ""
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) == 10:
        return f"91{digits}"
    return digits


def send_company_whatsapp(
    company_id: int,
    phone: str | None,
    message: str,
    *,
    pdf_bytes: bytes | None = None,
    filename: str | None = None,
) -> tuple[bool, str]:
    """Send a WhatsApp message (and optional PDF) via the company's connected Baileys session."""
    base = (settings.WHATSAPP_GATEWAY_URL or "").strip().rstrip("/")
    if not base:
        return False, "WhatsApp gateway URL not configured"

    digits = normalize_whatsapp_phone(phone)
    if not digits:
        return False, "No recipient phone number"

    headers: dict[str, str] = {}
    secret = (settings.WHATSAPP_GATEWAY_SECRET or "").strip()
    if secret:
        headers["x-gateway-secret"] = secret

    payload: dict[str, object] = {"to": digits, "message": message}
    if pdf_bytes:
        payload["document_base64"] = base64.b64encode(pdf_bytes).decode("ascii")
        payload["filename"] = filename or "document.pdf"
        payload["mimetype"] = "application/pdf"

    try:
        resp = httpx.post(
            f"{base}/sessions/company_{company_id}/send",
            headers=headers,
            json=payload,
            timeout=20.0,
        )
        if resp.status_code < 400:
            return True, f"Sent via WhatsApp to {digits}"
        return False, f"Gateway error ({resp.status_code}): {resp.text[:160]}"
    except Exception as exc:
        logger.debug("WhatsApp auto-send skipped for company %s: %s", company_id, exc)
        return False, str(exc)


async def read_pdf_response_bytes(resp) -> bytes:
    """Drain a Starlette StreamingResponse body_iterator into raw bytes."""
    chunks: list[bytes] = []
    async for chunk in resp.body_iterator:
        chunks.append(chunk if isinstance(chunk, (bytes, bytearray)) else bytes(chunk))
    return b"".join(chunks)


def send_document_whatsapp(
    db,
    active_company,
    *,
    ledger_id: int | None,
    explicit_phone: str | None = None,
    default_caption: str,
    custom_message: str | None = None,
    pdf_bytes: bytes,
    filename: str,
) -> dict[str, object]:
    """Shared WhatsApp delivery for Quotations, Challans, Credit/Debit Notes, Receipts, and Statements."""
    from fastapi import HTTPException
    from src.models.buyer import Buyer
    from src.services.tenant_quotas import effective_features_for

    if not effective_features_for(active_company).get("whatsapp_bot", False):
        raise HTTPException(
            status_code=403,
            detail="WhatsApp direct send requires a Pro/Enterprise plan or WhatsApp Bot feature enabled.",
        )

    phone = explicit_phone.strip() if explicit_phone and explicit_phone.strip() else None
    buyer = db.query(Buyer).filter(Buyer.id == ledger_id).first() if ledger_id else None
    if not phone and buyer:
        phone = getattr(buyer, "phone_number", None) or getattr(buyer, "phone", None)
    if not phone:
        raise HTTPException(
            status_code=400,
            detail="No WhatsApp phone number found on this party. Provide a phone number.",
        )

    caption = custom_message.strip() if custom_message and custom_message.strip() else default_caption
    ok, detail = send_company_whatsapp(
        active_company.id,
        phone,
        caption,
        pdf_bytes=pdf_bytes,
        filename=filename,
    )
    if not ok:
        raise HTTPException(status_code=502, detail=detail)
    return {"ok": True, "message": detail}
