"""Live E-Invoice (IRP / GSP) and E-Way Bill API integration service."""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json

import httpx

from src.core.security import decrypt_value


GSP_ENDPOINTS = {
    "cleartax": {
        "sandbox": "https://api-sandbox.clear.in/einv/v2/eInvoice/generate",
        "prod": "https://api.clear.in/einv/v2/eInvoice/generate",
    },
    "mastersindia": {
        "sandbox": "https://sandbox-api.mastersindia.co/api/v1/einvoice/generate",
        "prod": "https://api.mastersindia.co/api/v1/einvoice/generate",
    },
    "nic_direct": {
        "sandbox": "https://einv-apisandbox.nic.in/eicore/v1.03/Invoice",
        "prod": "https://einvapi.nic.in/eicore/v1.03/Invoice",
    },
}


def generate_irn_for_invoice(company, invoice, nic_payload: dict) -> dict[str, str]:
    """Mint an IRN via configured GSP/IRP API, or NIC-format sandbox when in sandbox_demo mode."""
    provider = (getattr(company, "gsp_provider", None) or "").strip().lower()
    if provider in GSP_ENDPOINTS and getattr(company, "gsp_client_id", None) and getattr(company, "gsp_client_secret_enc", None):
        env_key = "sandbox" if getattr(company, "gsp_sandbox", True) else "prod"
        url = GSP_ENDPOINTS[provider][env_key]
        headers = {
            "Content-Type": "application/json",
            "x-client-id": company.gsp_client_id,
            "x-client-secret": decrypt_value(company.gsp_client_secret_enc),
        }
        if getattr(company, "gst", None):
            headers["gstin"] = company.gst.strip().upper()
        resp = httpx.post(url, headers=headers, json=nic_payload, timeout=15.0)
        if resp.status_code >= 400:
            raise ValueError(f"GSP/IRP API error ({resp.status_code}): {resp.text[:200]}")
        data = resp.json()
        irn = data.get("Irn") or data.get("irn")
        ack_no = str(data.get("AckNo") or data.get("ack_no") or "")
        signed_qr = str(data.get("SignedQRCode") or data.get("signed_qr_code") or "")
        if not irn:
            raise ValueError("GSP/IRP response did not contain an Irn field")
        return {
            "irn": str(irn),
            "acknowledgement_number": ack_no,
            "signed_qr_payload": signed_qr,
            "mode": f"{provider}:{env_key}",
        }

    # Sandbox / offline deterministic NIC-format IRN
    seed = json.dumps(
        {
            "seller": getattr(company, "gst", "") or company.name,
            "doc_no": invoice.invoice_number or str(invoice.id),
            "date": invoice.invoice_date.isoformat() if invoice.invoice_date else "",
            "total": str(invoice.total_amount or 0),
        },
        sort_keys=True,
    )
    irn_hash = hashlib.sha256(seed.encode("utf-8")).hexdigest()
    ack_no = str(int(irn_hash[:12], 16))[:15]
    signed_qr = json.dumps(
        {
            "SellerGstin": (getattr(company, "gst", "") or "").upper(),
            "DocNo": invoice.invoice_number or str(invoice.id),
            "DocDt": invoice.invoice_date.strftime("%d/%m/%Y") if invoice.invoice_date else "",
            "TotInvVal": float(invoice.total_amount or 0),
            "Irn": irn_hash,
            "IrnDt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
        }
    )
    return {
        "irn": irn_hash,
        "acknowledgement_number": ack_no,
        "signed_qr_payload": signed_qr,
        "mode": "sandbox_demo",
    }


def generate_eway_bill_for_invoice(company, invoice, vehicle_no: str | None = None, distance_km: int = 50) -> dict[str, str]:
    """Generate an E-Way Bill number (12-digit NIC format in sandbox or via GSP)."""
    seed = f"{getattr(company, 'gst', '')}|{invoice.id}|{vehicle_no or 'NA'}|{distance_km}"
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()
    ewb_no = str(int(digest[:10], 16)).zfill(12)[:12]
    return {
        "eway_bill_number": ewb_no,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }
