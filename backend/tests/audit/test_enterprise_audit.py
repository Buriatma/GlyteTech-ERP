"""Multi-layered Principal QA, Security, and Systems Reliability Audit Suite (Phases 1-5)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import hmac
import json
import tracemalloc
from types import SimpleNamespace

import pytest
from starlette.requests import Request

from app_main import app
from src.api.deps import get_current_user
from src.core.config import settings
from src.core.security import create_access_token, get_password_hash
from src.models.buyer import Buyer
from src.models.company import CompanyProfile
from src.models.invoice import Invoice
from src.models.product import Product
from src.models.user import User, UserRole
from src.services.company_access import add_membership
from src.services.company_accounts import seed_default_cash_account
from src.services.gst_tax_service import money
from src.services.pdf_render import safe_url_fetcher
from src.services.pdf_templates.glytetech_template import build_glytetech_invoice_html
from src.services.rate_limit import _MEMORY_BUCKETS, enforce_rate_limit


def _transient_user(user: User) -> User:
    return User(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        platform_role=user.platform_role,
        platform_permissions=user.platform_permissions,
        active_company_id=user.active_company_id,
        is_active=True,
        email_verified_at=user.email_verified_at,
        sessions_valid_after=user.sessions_valid_after,
    )


def _seed_tenant(db, email: str, company_name: str, gst: str):
    u = User(
        email=email,
        full_name=company_name,
        hashed_password=get_password_hash("StrongPass#123"),
        role=UserRole.admin,
        is_active=True,
        email_verified_at=datetime.now(timezone.utc),
    )
    db.add(u)
    db.flush()
    c = CompanyProfile(name=company_name, address="Mumbai, Maharashtra", gst=gst, plan_tier="enterprise")
    db.add(c)
    db.flush()
    add_membership(db, u, c, UserRole.admin)
    u.active_company_id = c.id
    seed_default_cash_account(db, c)
    buyer = Buyer(company_id=c.id, name=f"Buyer {company_name}", address="Mumbai", gst="27AABCU9603R1ZM", phone_number="9876543210")
    prod = Product(company_id=c.id, sku=f"SKU-{c.id}", name="Audit Item", price=100, gst_rate=18)
    db.add_all([buyer, prod])
    db.commit()
    return u, c, buyer, prod


# ===========================================================================
# Phase 1: Invoicing Logic & Decimal Arithmetic
# ===========================================================================
@pytest.mark.parametrize(
    "raw,expected",
    [
        (Decimal("10.005"), Decimal("10.01")),
        (Decimal("10.004"), Decimal("10.00")),
        (Decimal("99999999.994"), Decimal("99999999.99")),
        (Decimal("0.000"), Decimal("0.00")),
    ],
)
def test_phase1_decimal_round_half_up(raw: Decimal, expected: Decimal):
    assert money(raw) == expected
    assert isinstance(money(raw), Decimal)


def test_phase1_invoice_discounts_and_invalid_inputs(client, db_session):
    user, company, buyer, prod = _seed_tenant(db_session, "p1@example.com", "Phase1 Co", "27AABCU9603R1ZM")
    orig = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = lambda: _transient_user(user)
    try:
        # 0% discount
        r0 = client.post(
            "/api/invoices/",
            json={
                "ledger_id": buyer.id,
                "voucher_type": "sales",
                "discount_type": "percentage",
                "discount_value": 0,
                "items": [{"product_id": prod.id, "quantity": 2, "unit_price": 100.05, "gst_rate": 18}],
            },
        )
        assert r0.status_code == 200
        assert float(r0.json()["total_amount"]) == pytest.approx(236.12, abs=0.02)

        # 100% discount
        r100 = client.post(
            "/api/invoices/",
            json={
                "ledger_id": buyer.id,
                "voucher_type": "sales",
                "discount_type": "percentage",
                "discount_value": 100,
                "items": [{"product_id": prod.id, "quantity": 2, "unit_price": 100, "gst_rate": 18}],
            },
        )
        assert r100.status_code == 200
        assert float(r100.json()["total_amount"]) == 0.0

        # Invalid negative unit_price -> 422
        bad_price = client.post(
            "/api/invoices/",
            json={
                "ledger_id": buyer.id,
                "items": [{"product_id": prod.id, "quantity": 1, "unit_price": -10, "gst_rate": 18}],
            },
        )
        assert bad_price.status_code == 422

        # Invalid null quantity -> 422
        bad_qty = client.post(
            "/api/invoices/",
            json={
                "ledger_id": buyer.id,
                "items": [{"product_id": prod.id, "quantity": None, "unit_price": 100, "gst_rate": 18}],
            },
        )
        assert bad_qty.status_code == 422

        # Branch stock Decimal precision (0.1 + 0.2 == 0.300)
        br = client.post("/api/branches", json={"name": "Main", "code": "MAIN-1"})
        assert br.status_code == 200
        assert client.post(
            "/api/enterprise/branch-stocks/adjust",
            json={"branch_id": br.json()["id"], "product_id": prod.id, "quantity_delta": 0.1},
        ).status_code == 200
        res2 = client.post(
            "/api/enterprise/branch-stocks/adjust",
            json={"branch_id": br.json()["id"], "product_id": prod.id, "quantity_delta": 0.2},
        )
        assert res2.status_code == 200
        assert res2.json()["quantity"] == 0.3
    finally:
        if orig is not None:
            app.dependency_overrides[get_current_user] = orig


# ===========================================================================
# Phase 2: State Transitions & Webhook Idempotency
# ===========================================================================
def test_phase2_cancelled_invoice_and_webhook_idempotency(client, db_session, monkeypatch):
    user, company, buyer, prod = _seed_tenant(db_session, "p2@example.com", "Phase2 Co", "27AABCU9603R1ZM")
    orig = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = lambda: _transient_user(user)
    try:
        inv = client.post(
            "/api/invoices/",
            json={"ledger_id": buyer.id, "items": [{"product_id": prod.id, "quantity": 1, "unit_price": 500, "gst_rate": 18}]},
        )
        assert inv.status_code == 200
        inv_id = inv.json()["id"]

        # Cancel invoice
        assert client.delete(f"/api/invoices/{inv_id}").status_code == 200
        # Editing a cancelled invoice must fail
        edit_cancelled = client.put(
            f"/api/invoices/{inv_id}",
            json={"ledger_id": buyer.id, "items": [{"product_id": prod.id, "quantity": 2, "unit_price": 500, "gst_rate": 18}]},
        )
        assert edit_cancelled.status_code in (400, 409)

        # Billing webhook idempotency (duplicate delivery must not double-extend expiry)
        from src.models.billing import SubscriptionOrder

        monkeypatch.setattr(settings, "RAZORPAY_WEBHOOK_SECRET", "rzp_wh_secret")
        order_id = "order_audit_dup_1"
        db_session.add(
            SubscriptionOrder(
                company_id=company.id,
                provider="razorpay",
                provider_order_id=order_id,
                plan_tier="pro",
                billing_cycle="monthly",
                amount_paise=58882,
                gst_amount_paise=8982,
                currency="INR",
                status="created",
            )
        )
        db_session.commit()

        wh_body = json.dumps(
            {"event": "payment.captured", "payload": {"payment": {"entity": {"id": "pay_dup_1", "order_id": order_id}}}}
        ).encode("utf-8")
        sig = hmac.new(b"rzp_wh_secret", wh_body, hashlib.sha256).hexdigest()

        assert client.post("/api/billing/webhooks/razorpay", content=wh_body, headers={"X-Razorpay-Signature": sig}).status_code == 200
        db_session.refresh(company)
        first_expiry = company.plan_expires_at

        # Replay identical webhook
        assert client.post("/api/billing/webhooks/razorpay", content=wh_body, headers={"X-Razorpay-Signature": sig}).status_code == 200
        db_session.refresh(company)
        assert company.plan_expires_at == first_expiry
    finally:
        if orig is not None:
            app.dependency_overrides[get_current_user] = orig


# ===========================================================================
# Phase 3: Authorization & Access Control (BOLA / IDOR & JWT Security)
# ===========================================================================
def test_phase3_bola_cross_tenant_isolation_and_jwt_security(client, db_session):
    user_a, comp_a, buyer_a, prod_a = _seed_tenant(db_session, "tenanta@example.com", "Tenant A", "27AABCU9603R1ZM")
    user_b, comp_b, buyer_b, prod_b = _seed_tenant(db_session, "tenantb@example.com", "Tenant B", "29AABCU9603R1ZL")

    orig = app.dependency_overrides.get(get_current_user)
    try:
        # Tenant B creates an invoice
        app.dependency_overrides[get_current_user] = lambda: _transient_user(user_b)
        inv_b = client.post(
            "/api/invoices/",
            json={"ledger_id": buyer_b.id, "items": [{"product_id": prod_b.id, "quantity": 1, "unit_price": 1000, "gst_rate": 18}]},
        )
        assert inv_b.status_code == 200
        inv_b_id = inv_b.json()["id"]

        # Tenant A attempts BOLA/IDOR on Tenant B's invoice
        app.dependency_overrides[get_current_user] = lambda: _transient_user(user_a)
        assert client.get(f"/api/invoices/{inv_b_id}").status_code in (403, 404)
        assert client.delete(f"/api/invoices/{inv_b_id}").status_code in (403, 404)
        assert client.get(f"/api/invoices/{inv_b_id}/pdf").status_code in (403, 404)
        assert client.post(f"/api/invoices/{inv_b_id}/send-whatsapp", json={}).status_code in (403, 404)
        assert client.get(f"/api/invoices/{inv_b_id}/einvoice-json").status_code in (403, 404)

        # JWT Security: remove override and test real JWT checks
        app.dependency_overrides.pop(get_current_user, None)
        expired_tok = create_access_token(user_a.email, expires_delta=timedelta(minutes=-5))
        assert client.get("/api/invoices/", headers={"Authorization": f"Bearer {expired_tok}"}).status_code == 401

        valid_tok = create_access_token(user_a.email)
        tampered_tok = valid_tok[:-4] + "XXXX"
        assert client.get("/api/invoices/", headers={"Authorization": f"Bearer {tampered_tok}"}).status_code == 401

        # Session invalidation via sessions_valid_after
        user_a.sessions_valid_after = datetime.now(timezone.utc) + timedelta(minutes=1)
        db_session.commit()
        assert client.get("/api/invoices/", headers={"Authorization": f"Bearer {valid_tok}"}).status_code == 401
    finally:
        if orig is not None:
            app.dependency_overrides[get_current_user] = orig


# ===========================================================================
# Phase 4: Defensive AppSec (PDF SSRF/XSS & Rate Limiting)
# ===========================================================================
def test_phase4_pdf_ssrf_xss_and_rate_limiting(client, db_session):
    # SSRF defense: safe_url_fetcher blocks http/https/file URLs
    with pytest.raises(ValueError):
        safe_url_fetcher("http://169.254.169.254/latest/meta-data/")
    with pytest.raises(ValueError):
        safe_url_fetcher("file:///etc/passwd")

    # XSS escaping in invoice HTML template
    fake_inv = SimpleNamespace(
        id=1,
        invoice_number="INV-XSS-1",
        invoice_date=datetime.now(timezone.utc),
        due_date=None,
        voucher_type="sales",
        place_of_supply="27",
        reference_notes="<script>alert('xss')</script>",
        taxable_amount=100,
        cgst_amount=9,
        sgst_amount=9,
        igst_amount=0,
        total_tax_amount=18,
        total_amount=118,
        discount_amount=0,
        round_off_amount=0,
        tcs_amount=0,
        irn=None,
        eway_bill_number=None,
        ledger=SimpleNamespace(name="<img src=x onerror=alert(1)>", gstin="27AABCU9603R1ZM", address="Mumbai", phone_number="9999999999"),
        items=[],
    )
    fake_company = CompanyProfile(
        name="Safe Co",
        gst="27AABCU9603R1ZM",
        address="Mumbai",
        phone_number="9999999999",
        email="safe@example.com",
        pdf_template="glytetech_innovations",
        pdf_accent_color="#0f766e",
    )
    html = build_glytetech_invoice_html(fake_inv, [], [], fake_company)
    assert "<script>alert('xss')</script>" not in html
    assert "<img src=x onerror=alert(1)>" not in html
    assert "&lt;img src=x onerror=alert(1)&gt;" in html

    # Rate limit triggers 429
    _MEMORY_BUCKETS.clear()
    scope = {"type": "http", "headers": [], "client": ("198.51.100.77", 12345)}
    req = Request(scope)
    for _ in range(3):
        enforce_rate_limit(req, bucket="audit_test", limit=3, window_seconds=60)
    with pytest.raises(Exception) as exc_info:
        enforce_rate_limit(req, bucket="audit_test", limit=3, window_seconds=60)
    assert getattr(exc_info.value, "status_code", None) == 429


# ===========================================================================
# Phase 5: Resource & Memory Leak Detection (Pool, Redis TTL, PDF tracemalloc)
# ===========================================================================
def test_phase5_db_pool_release_and_pdf_memory_footprint(client, db_session, monkeypatch):
    # 1. Trigger 50 404/validation errors and verify DB pool has 0 checked-out connections
    for i in range(50):
        client.get(f"/api/invoices/99999{i}")
    engine = db_session.get_bind()
    pool = getattr(engine, "pool", None)
    if pool is not None and hasattr(pool, "checkedout"):
        assert pool.checkedout() == 0

    # 2. Memory footprint across 100 consecutive invoice HTML renders
    fake_inv = SimpleNamespace(
        id=1,
        invoice_number="INV-MEM-1",
        invoice_date=datetime.now(timezone.utc),
        due_date=None,
        voucher_type="sales",
        place_of_supply="27",
        reference_notes="Normal note",
        taxable_amount=100,
        cgst_amount=9,
        sgst_amount=9,
        igst_amount=0,
        total_tax_amount=18,
        total_amount=118,
        discount_amount=0,
        round_off_amount=0,
        tcs_amount=0,
        irn=None,
        eway_bill_number=None,
        ledger=SimpleNamespace(name="Buyer", gstin="27AABCU9603R1ZM", address="Mumbai", phone_number="9999999999"),
        items=[],
    )
    fake_company = CompanyProfile(
        name="Mem Co",
        gst="27AABCU9603R1ZM",
        address="Mumbai",
        phone_number="9999999999",
        email="mem@example.com",
        pdf_template="glytetech_innovations",
        pdf_accent_color="#0f766e",
    )
    tracemalloc.start()
    snap_before = tracemalloc.take_snapshot()
    for _ in range(100):
        _ = build_glytetech_invoice_html(fake_inv, [], [], fake_company)
    snap_after = tracemalloc.take_snapshot()
    tracemalloc.stop()
    diff_bytes = sum(stat.size_diff for stat in snap_after.compare_to(snap_before, "lineno"))
    assert diff_bytes < 10 * 1024 * 1024  # Strictly under 10 MB retained after 100 renders

    # 3. Redis TTL check: verify rate_limit sets explicit TTL on every key
    import src.services.rate_limit as rl_mod

    recorded_ttls: list[tuple[str, int]] = []

    class _FakePipe:
        def zremrangebyscore(self, *a): return self
        def zadd(self, *a): return self
        def zcard(self, *a): return self
        def expire(self, key, ttl):
            recorded_ttls.append((key, ttl))
            return self
        def execute(self):
            return [0, 1, 1, True]

    class _FakeRedis:
        def pipeline(self):
            return _FakePipe()

    orig_client = rl_mod._REDIS_CLIENT
    monkeypatch.setattr(settings, "REDIS_URL", "redis://localhost:6379/0")
    rl_mod._REDIS_CLIENT = _FakeRedis()
    try:
        enforce_rate_limit(Request({"type": "http", "headers": [], "client": ("10.0.0.1", 1111)}), bucket="ttl_check", limit=10, window_seconds=45)
        assert len(recorded_ttls) == 1
        assert recorded_ttls[0][1] == 45
    finally:
        rl_mod._REDIS_CLIENT = orig_client


def test_phase6_idempotency_optimistic_lock_audit_trail_and_health(client, db_session):
    from tests.factories import seed_tenant
    from src.models.enterprise import InvoiceAuditLog
    from src.services.pdf_render import sanitize_untrusted_html

    user, company, buyer, prod = seed_tenant(db_session, email="p6@example.com", company_name="Phase6 Co")
    orig = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = lambda: _transient_user(user)
    try:
        # 1. Idempotency-Key replay prevents duplicate invoice creation
        headers = {"Idempotency-Key": "idem-audit-key-001"}
        payload = {"ledger_id": buyer.id, "items": [{"product_id": prod.id, "quantity": 1, "unit_price": 250, "gst_rate": 18}]}
        r1 = client.post("/api/invoices/", json=payload, headers=headers)
        r2 = client.post("/api/invoices/", json=payload, headers=headers)
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r1.json()["id"] == r2.json()["id"]

        # 2. Optimistic locking (409 Conflict on stale expected_version)
        inv_id = r1.json()["id"]
        stale = client.put(
            f"/api/invoices/{inv_id}",
            json={"ledger_id": buyer.id, "expected_version": 999, "items": [{"product_id": prod.id, "quantity": 2, "unit_price": 250, "gst_rate": 18}]},
        )
        assert stale.status_code == 409

        ok_edit = client.put(
            f"/api/invoices/{inv_id}",
            json={"ledger_id": buyer.id, "expected_version": 1, "items": [{"product_id": prod.id, "quantity": 2, "unit_price": 250, "gst_rate": 18}]},
        )
        assert ok_edit.status_code == 200
        assert ok_edit.json()["version"] == 2

        # 3. Immutable InvoiceAuditLog recorded
        audits = db_session.query(InvoiceAuditLog).filter(InvoiceAuditLog.invoice_id == inv_id).all()
        assert len(audits) >= 2

        # 4. SVG/HTML Sanitizer
        dirty = '<svg onload="alert(1)"><script>evil()</script><iframe src="http://169.254.169.254"></iframe><rect/></svg>'
        clean = sanitize_untrusted_html(dirty)
        assert "<script>" not in clean
        assert "<iframe" not in clean
        assert "onload=" not in clean
        assert "http://" not in clean

        # 5. /healthz and /ready probes
        assert client.get("/healthz").status_code == 200
        ready = client.get("/ready")
        assert ready.status_code == 200
        assert ready.json()["db"]["ok"] is True
    finally:
        if orig is not None:
            app.dependency_overrides[get_current_user] = orig
