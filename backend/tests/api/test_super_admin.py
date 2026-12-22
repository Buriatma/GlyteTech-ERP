"""Tests for platform Super Admin endpoints, RBAC, quotas, security, and template gating."""

from datetime import datetime, timedelta, timezone

from app_main import app
from src.api.deps import get_current_user
from src.core.config import settings
from src.models.company import CompanyProfile
from src.models.company_membership import CompanyMembership
from src.models.user import User, UserRole


def _seed_admin_and_company(db_session, *, verified: bool = True):
    user = User(
        id=1,
        email="test@example.com",
        full_name="Test Admin",
        role=UserRole.admin,
        email_verified_at=datetime.now(timezone.utc) if verified else None,
    )
    company = CompanyProfile(
        name="GlyteTech Demo Pvt Ltd",
        address="Mumbai, Maharashtra",
    )
    db_session.add(user)
    db_session.add(company)
    db_session.flush()
    db_session.add(
        CompanyMembership(
            user_id=user.id,
            company_id=company.id,
            role=UserRole.admin,
            is_active=True,
        )
    )
    db_session.commit()
    return user, company


def _transient_user(user: User) -> User:
    return User(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        is_active=True,
        email_verified_at=user.email_verified_at,
    )


def test_super_admin_requires_platform_admin_and_verified_email_and_ip(client, db_session, monkeypatch):
    user, _ = _seed_admin_and_company(db_session, verified=False)
    monkeypatch.setattr(settings, "DEPLOYMENT_MODE", "shared_hosting")
    monkeypatch.setattr(settings, "PLATFORM_ADMIN_EMAILS", user.email)
    orig = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = lambda: _transient_user(user)
    try:
        # Unverified email must be rejected in shared hosting
        assert client.get("/api/super-admin/overview").status_code == 403

        # Verify email, then test /auth/me + IP allowlist
        user.email_verified_at = datetime.now(timezone.utc)
        db_session.commit()

        me_res = client.get("/api/auth/me")
        assert me_res.status_code == 200
        assert me_res.json()["can_manage_platform"] is True
        assert me_res.json()["platform_role"] == "super_admin"

        monkeypatch.setattr(settings, "PLATFORM_ADMIN_ALLOWED_IPS", "203.0.113.10")
        assert client.get("/api/super-admin/overview").status_code == 403
        assert client.get("/api/super-admin/overview", headers={"x-forwarded-for": "203.0.113.10"}).status_code == 200
    finally:
        if orig is not None:
            app.dependency_overrides[get_current_user] = orig


def test_super_admin_tenants_manual_create_quotas_and_audit_logs(client, db_session, monkeypatch):
    user, company = _seed_admin_and_company(db_session)
    monkeypatch.setattr(settings, "DEPLOYMENT_MODE", "shared_hosting")
    monkeypatch.setattr(settings, "PLATFORM_ADMIN_EMAILS", user.email)
    orig = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = lambda: _transient_user(user)
    try:

        # Create a business manually
        created = client.post(
            "/api/super-admin/tenants",
            json={
                "name": "Apex Traders",
                "address": "Pune, Maharashtra",
                "gst": "27ABCDE1234F1Z5",
                "owner_name": "Apex Owner",
                "owner_email": "owner@apextraders.in",
                "plan_tier": "pro",
                "max_users": 3,
                "max_invoices_per_month": 500,
                "allow_glytetech_templates": False,
            },
        )
        assert created.status_code == 201
        created_body = created.json()
        assert created_body["name"] == "Apex Traders"
        assert created_body["plan_tier"] == "pro"
        assert created_body["max_users"] == 3
        assert created_body["allow_glytetech_templates"] is False

        # Enforce max_users=1 on existing company when adding a 2nd user
        q_update = client.patch(
            f"/api/super-admin/tenants/{company.id}",
            json={"max_users": 1, "is_suspended": False},
        )
        assert q_update.status_code == 200
        add_user = client.post(
            "/api/users/",
            json={
                "email": "second@example.com",
                "full_name": "Second User",
                "password": "Password123!",
                "role": "staff",
            },
        )
        assert add_user.status_code == 402
        assert "limit" in add_user.json()["detail"].lower()

        # Enforce expired plan on invoice creation (past 3-day grace period)
        exp = (datetime.now(timezone.utc) - timedelta(days=5)).isoformat()
        client.patch(f"/api/super-admin/tenants/{company.id}", json={"plan_expires_at": exp})
        inv = client.post(
            "/api/invoices/",
            json={"ledger_id": 1, "items": []},
        )
        assert inv.status_code == 402
        assert "expired" in inv.json()["detail"].lower()

        # Audit logs should capture platform actions
        logs = client.get("/api/super-admin/audit-logs")
        assert logs.status_code == 200
        assert logs.json()["total"] >= 2
    finally:
        if orig is not None:
            app.dependency_overrides[get_current_user] = orig


def test_platform_team_roles_and_glytetech_template_gate(client, db_session, monkeypatch):
    user, company = _seed_admin_and_company(db_session)
    monkeypatch.setattr(settings, "DEPLOYMENT_MODE", "shared_hosting")
    monkeypatch.setattr(settings, "PLATFORM_ADMIN_EMAILS", user.email)
    orig = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = lambda: _transient_user(user)
    try:
        # Assign a sales team member
        assigned = client.post(
            "/api/super-admin/team",
            json={
                "email": "sales@glyte.tech",
                "full_name": "Sales Rep",
                "password": "Password123!",
                "platform_role": "sales",
            },
        )
        assert assigned.status_code == 200
        assert assigned.json()["platform_role"] == "sales"

        team = client.get("/api/super-admin/team")
        assert team.status_code == 200
        assert any(m["email"] == "sales@glyte.tech" and m["platform_role"] == "sales" for m in team.json())

        # Revoke sales role
        sales_id = assigned.json()["id"]
        revoked = client.delete(f"/api/super-admin/team/{sales_id}")
        assert revoked.status_code == 200

        # GlyteTech template gating for non-platform-admin company users
        monkeypatch.setattr(settings, "PLATFORM_ADMIN_EMAILS", "someoneelse@glyte.tech")
        blocked_tpl = client.put(
            "/api/company/template",
            json={"pdf_template": "glytetech_innovations", "pdf_accent_color": "#0f766e"},
        )
        assert blocked_tpl.status_code == 403

        # Allow classic_gst
        ok_tpl = client.put(
            "/api/company/template",
            json={"pdf_template": "classic_gst", "pdf_accent_color": "#0f766e"},
        )
        assert ok_tpl.status_code == 200

        # Enable allow_glytetech_templates on company and retry
        company.allow_glytetech_templates = True
        db_session.commit()
        allowed_tpl = client.put(
            "/api/company/template",
            json={"pdf_template": "glytetech_innovations", "pdf_accent_color": "#0f766e"},
        )
        assert allowed_tpl.status_code == 200

        # Save and clear global platform SMTP config
        monkeypatch.setattr(settings, "PLATFORM_ADMIN_EMAILS", user.email)
        saved_mail = client.put(
            "/api/super-admin/mail-config",
            json={
                "host": "smtp.zoho.in",
                "port": 465,
                "username": "info@glyte.tech",
                "password": "app-password-123",
                "from_email": "info@glyte.tech",
                "from_name": "GlyteTech-ERP",
                "use_tls": True,
            },
        )
        assert saved_mail.status_code == 200
        assert saved_mail.json()["host"] == "smtp.zoho.in"

        cleared_mail = client.delete("/api/super-admin/mail-config")
        assert cleared_mail.status_code == 200

        # Phase 2: BYO Database (connect temp SQLite, test, init schema, revert to shared)
        import os
        if os.path.exists("/tmp/test_byo_phase2.db"):
            os.remove("/tmp/test_byo_phase2.db")
        byo_url = "sqlite:////tmp/test_byo_phase2.db"
        byo_set = client.put(
            f"/api/super-admin/tenants/{company.id}/database",
            json={"db_mode": "byo", "database_url": byo_url},
        )
        assert byo_set.status_code == 200
        assert byo_set.json()["db_mode"] == "byo"

        byo_test = client.post(
            f"/api/super-admin/tenants/{company.id}/database/test",
            json={},
        )
        assert byo_test.status_code == 200
        assert byo_test.json()["ok"] is True

        byo_init = client.post(f"/api/super-admin/tenants/{company.id}/database/init-schema")
        assert byo_init.status_code == 200
        assert byo_init.json()["ok"] is True

        byo_revert = client.put(
            f"/api/super-admin/tenants/{company.id}/database",
            json={"db_mode": "shared"},
        )
        assert byo_revert.status_code == 200
        assert byo_revert.json()["db_mode"] == "shared"

        # Phase 2: Platform announcement & maintenance mode
        updated_notice = client.put(
            "/api/super-admin/platform-settings",
            json={
                "announcement_enabled": True,
                "announcement_message": "Scheduled upgrade tonight",
                "announcement_level": "warning",
                "maintenance_mode": True,
                "maintenance_message": "Maintenance in progress",
            },
        )
        assert updated_notice.status_code == 200
        assert updated_notice.json()["maintenance_mode"] is True

        public_notice = client.get("/api/auth/platform-notice")
        assert public_notice.status_code == 200
        assert public_notice.json()["announcement_enabled"] is True
        assert public_notice.json()["maintenance_mode"] is True

        # Non-platform user gets 503 during maintenance mode
        monkeypatch.setattr(settings, "PLATFORM_ADMIN_EMAILS", "other-admin@example.com")
        maint_resp = client.get("/api/invoices/")
        assert maint_resp.status_code == 503

        # Restore platform admin and disable maintenance mode
        monkeypatch.setattr(settings, "PLATFORM_ADMIN_EMAILS", user.email)
        disable_maint = client.put(
            "/api/super-admin/platform-settings",
            json={
                "announcement_enabled": False,
                "announcement_message": "",
                "announcement_level": "info",
                "maintenance_mode": False,
                "maintenance_message": "",
            },
        )
        assert disable_maint.status_code == 200

        # Phase 2: Force logout & set temporary password
        force_logout = client.post(f"/api/super-admin/users/{user.id}/force-logout")
        assert force_logout.status_code == 200

        set_pw = client.post(
            f"/api/super-admin/users/{user.id}/set-password",
            json={"new_password": "TempPassword#2026"},
        )
        assert set_pw.status_code == 200

        # System health & DB usage endpoint
        health = client.get("/api/super-admin/system-health")
        assert health.status_code == 200
        assert health.json()["db_ok"] is True
        assert "services" in health.json()

        # Edit platform team member
        assigned2 = client.post(
            "/api/super-admin/team",
            json={
                "email": "support@glyte.tech",
                "full_name": "Support One",
                "password": "Password123!",
                "platform_role": "support",
            },
        )
        assert assigned2.status_code == 200
        edited = client.patch(
            f"/api/super-admin/team/{assigned2.json()['id']}",
            json={"full_name": "Support Lead", "platform_role": "sales", "is_active": True},
        )
        assert edited.status_code == 200
        assert edited.json()["full_name"] == "Support Lead"
        assert edited.json()["platform_role"] == "sales"

        # Tenant self-service BYO DB settings (gated to enterprise)
        db_status = client.get("/api/company/database")
        assert db_status.status_code == 200
        assert db_status.json()["can_use_byo_db"] is False

        company.plan_tier = "enterprise"
        db_session.commit()
        db_status_ent = client.get("/api/company/database")
        assert db_status_ent.status_code == 200
        assert db_status_ent.json()["can_use_byo_db"] is True

        # HSN search by product name
        hsn = client.get("/api/products/hsn-search", params={"q": "solar"})
        assert hsn.status_code == 200
        assert any(item["code"] == "8541" for item in hsn.json()["items"])

        # Support & Ticketing flow (tenant creates -> super admin replies)
        created_ticket = client.post(
            "/api/support-tickets",
            json={
                "subject": "Need help with GSTR-1 export",
                "category": "technical",
                "priority": "high",
                "message": "Export button shows warning on HSN 8541.",
            },
        )
        assert created_ticket.status_code == 200
        tid = created_ticket.json()["id"]

        admin_tickets = client.get("/api/super-admin/tickets")
        assert admin_tickets.status_code == 200
        assert any(t["id"] == tid for t in admin_tickets.json()["items"])

        replied = client.post(
            f"/api/super-admin/tickets/{tid}/reply",
            json={"message": "We updated the HSN mapping for you.", "status": "waiting_user"},
        )
        assert replied.status_code == 200
        assert replied.json()["status"] == "waiting_user"
        assert len(replied.json()["messages"]) == 2

        # Step A: 100% BYO DB Isolation test (product created in BYO DB does not touch primary DB)
        import os
        iso_db_path = "/tmp/test_byo_isolation.db"
        if os.path.exists(iso_db_path):
            os.remove(iso_db_path)
        iso_url = f"sqlite:///{iso_db_path}"
        set_byo = client.put(
            "/api/company/database",
            json={"db_mode": "byo", "database_url": iso_url},
        )
        assert set_byo.status_code == 200
        init_byo = client.post("/api/company/database/init-schema")
        assert init_byo.status_code == 200

        prod_resp = client.post(
            "/api/products/",
            json={
                "name": "Isolated BYO Product",
                "sku": "BYO-ISO-001",
                "price": 1000.0,
                "gst_rate": 18.0,
                "hsn_sac": "8471",
            },
        )
        assert prod_resp.status_code in (200, 201)

        from src.models.product import Product
        assert db_session.query(Product).filter(Product.sku == "BYO-ISO-001").first() is None

        # Revert to shared DB
        revert_byo = client.put("/api/company/database", json={"db_mode": "shared"})
        assert revert_byo.status_code == 200
        if os.path.exists(iso_db_path):
            os.remove(iso_db_path)

        # Step B: Per-Tenant Feature Flags override
        monkeypatch.setattr(settings, "PLATFORM_ADMIN_EMAILS", user.email)
        ff_resp = client.patch(
            f"/api/super-admin/tenants/{company.id}",
            json={"feature_flags": {"bom": False, "mcp_ai": True}},
        )
        assert ff_resp.status_code == 200
        assert ff_resp.json()["effective_features"]["bom"] is False
        assert ff_resp.json()["effective_features"]["mcp_ai"] is True

        # Step C: Controlled Support Impersonation (blocked until tenant grants consent)
        blocked_imp = client.post(f"/api/super-admin/tenants/{company.id}/impersonate")
        assert blocked_imp.status_code == 403

        grant_sa = client.post("/api/company/support-access", json={"hours": 2, "scope": "read_only"})
        assert grant_sa.status_code == 200
        assert grant_sa.json()["active"] is True

        ok_imp = client.post(f"/api/super-admin/tenants/{company.id}/impersonate")
        assert ok_imp.status_code == 200
        assert ok_imp.json()["support_scope"] == "read_only"

        revoke_sa = client.delete("/api/company/support-access")
        assert revoke_sa.status_code == 200
        assert revoke_sa.json()["active"] is False

        # Step D: Billing plans + Razorpay webhook activation + admin billing orders
        plans_resp = client.get("/api/billing/plans")
        assert plans_resp.status_code == 200
        assert len(plans_resp.json()["plans"]) == 3

        import hashlib
        import hmac
        import json as _json
        from src.models.billing import SubscriptionOrder

        order = SubscriptionOrder(
            company_id=company.id,
            provider="razorpay",
            provider_order_id="order_test_123",
            plan_tier="pro",
            billing_cycle="monthly",
            amount_paise=58882,
            gst_amount_paise=8982,
            currency="INR",
            status="created",
        )
        db_session.add(order)
        db_session.commit()

        monkeypatch.setattr(settings, "RAZORPAY_WEBHOOK_SECRET", "rzp_wh_secret")
        wh_body = _json.dumps(
            {
                "event": "payment.captured",
                "payload": {"payment": {"entity": {"id": "pay_test_999", "order_id": "order_test_123"}}},
            }
        ).encode("utf-8")
        wh_sig = hmac.new(b"rzp_wh_secret", wh_body, hashlib.sha256).hexdigest()
        wh_resp = client.post(
            "/api/billing/webhooks/razorpay",
            content=wh_body,
            headers={"X-Razorpay-Signature": wh_sig, "Content-Type": "application/json"},
        )
        assert wh_resp.status_code == 200

        admin_orders = client.get("/api/super-admin/billing/orders")
        assert admin_orders.status_code == 200
        assert admin_orders.json()["paid_count"] >= 1

        # Step E: WhatsApp Gateway status (gracefully reports not_configured when unset)
        monkeypatch.setattr(settings, "WHATSAPP_GATEWAY_URL", "")
        wa_status = client.get("/api/super-admin/whatsapp/status")
        assert wa_status.status_code == 200
        assert wa_status.json()["configured"] is False

        # Company WhatsApp QR gating: blocked on Free, allowed on Pro
        company.plan_tier = "free"
        db_session.commit()
        co_wa_free = client.get("/api/company/whatsapp/status")
        assert co_wa_free.status_code == 200
        assert co_wa_free.json()["allowed"] is False
        assert client.post("/api/company/whatsapp/connect").status_code == 403

        company.plan_tier = "pro"
        db_session.commit()
        co_wa_pro = client.get("/api/company/whatsapp/status")
        assert co_wa_pro.status_code == 200
        assert co_wa_pro.json()["allowed"] is True

        # WhatsApp auto-send preferences toggle
        wa_prefs = client.put(
            "/api/company/whatsapp/preferences",
            json={"auto_send_invoice": True, "auto_send_receipt": True},
        )
        assert wa_prefs.status_code == 200
        assert wa_prefs.json()["auto_send_invoice"] is True
        assert wa_prefs.json()["auto_send_receipt"] is True

        # Platform Shard Pool Manager
        if os.path.exists("/tmp/test_shard_pool.db"):
            os.remove("/tmp/test_shard_pool.db")
        shard_create = client.post(
            "/api/super-admin/shards",
            json={"name": "Shard Test 1", "database_url": "sqlite:////tmp/test_shard_pool.db", "max_tenants": 50},
        )
        assert shard_create.status_code == 200
        sid = shard_create.json()["id"]
        assert client.get("/api/super-admin/shards").status_code == 200
        assert client.delete(f"/api/super-admin/shards/{sid}").status_code == 200

        # 3-day expiry grace period vs expired read-only
        from datetime import datetime, timedelta, timezone
        from src.services.tenant_quotas import plan_expiry_state

        company.plan_expires_at = datetime.now(timezone.utc) - timedelta(days=1)
        db_session.commit()
        assert plan_expiry_state(company)[0] == "grace"

        company.plan_expires_at = datetime.now(timezone.utc) - timedelta(days=5)
        db_session.commit()
        assert plan_expiry_state(company)[0] == "expired"

        # Enterprise Storage Pool (R2/B2) + Tenant BYO Storage
        b_resp = client.post(
            "/api/super-admin/storage-buckets",
            json={
                "name": "R2 India Bucket",
                "provider": "r2",
                "endpoint_url": "https://acct.r2.cloudflarestorage.com",
                "bucket_name": "glyte-assets",
                "access_key_id": "ak_test_123",
                "secret_access_key": "sk_test_123",
            },
        )
        assert b_resp.status_code == 200
        bid = b_resp.json()["id"]
        assert client.get("/api/super-admin/storage-buckets").status_code == 200
        assert client.delete(f"/api/super-admin/storage-buckets/{bid}").status_code == 200

        company.plan_tier = "enterprise"
        company.plan_expires_at = None
        db_session.commit()
        assert client.get("/api/company/storage").json()["can_use_byo_storage"] is True

        # Multi-Shard migration runner
        assert client.post("/api/super-admin/shards/migrate-all").status_code == 200

        # Multi-Branch & Tally XML export
        br = client.post(
            "/api/branches",
            json={"name": "Delhi Branch", "code": "DEL-01", "is_default": True},
        )
        assert br.status_code == 200
        assert len(client.get("/api/branches").json()["items"]) == 1

        tally = client.get("/api/ledgers/tally-xml")
        assert tally.status_code == 200
        assert "<ENVELOPE>" in tally.text

        # Direct WhatsApp send route (import & feature check)
        assert client.post("/api/invoices/999999/send-whatsapp", json={}).status_code == 404

        # Enterprise Suite: Maker-Checker, 2FA/SSO/IP, Bank Feed, Stock Transfers, DR Backups, /metrics
        assert client.put(
            "/api/enterprise/approval-settings",
            json={"maker_checker_enabled": True, "approval_threshold_amount": 25000},
        ).status_code == 200
        ap = client.post(
            "/api/enterprise/approvals",
            json={"entity_type": "purchase_order", "entity_label": "PO-101", "amount": 60000},
        )
        assert ap.status_code == 200
        # Maker-Checker blocks self-approval
        assert client.post(
            f"/api/enterprise/approvals/{ap.json()['id']}/decision",
            json={"decision": "approved"},
        ).status_code == 400
        assert client.post(
            f"/api/enterprise/approvals/{ap.json()['id']}/decision",
            json={"decision": "rejected", "review_note": "Needs revised quote"},
        ).status_code == 200

        totp = client.post("/api/enterprise/2fa/setup")
        assert totp.status_code == 200
        assert "otpauth_uri" in totp.json()
        import time
        from src.api.routes.enterprise import _totp_code
        valid_code = _totp_code(totp.json()["secret"], int(time.time() // 30))
        assert client.post("/api/enterprise/2fa/verify", json={"code": valid_code}).status_code == 200
        # Enforce 2FA on /api/auth/login
        assert client.post("/api/auth/login", json={"email": user.email, "password": "TempPassword#2026"}).status_code == 403
        assert client.post("/api/auth/login", json={"email": user.email, "password": "TempPassword#2026", "totp_code": "000000"}).status_code == 401
        assert client.post("/api/auth/login", json={"email": user.email, "password": "TempPassword#2026", "totp_code": valid_code}).status_code == 200

        # Enforce IP Allowlist in get_active_company
        assert client.put(
            "/api/enterprise/security-settings",
            json={"require_2fa": True, "ip_allowlist": "10.0.0.0/8", "sso_provider": "oidc", "sso_enabled": False},
        ).status_code == 200
        assert client.get("/api/branches", headers={"x-forwarded-for": "203.0.113.5"}).status_code == 403
        assert client.get("/api/branches", headers={"x-forwarded-for": "10.1.2.3"}).status_code == 200
        # Clear IP allowlist for remaining assertions
        assert client.put(
            "/api/enterprise/security-settings",
            json={"require_2fa": False, "ip_allowlist": "", "sso_provider": "oidc", "sso_enabled": False},
        ).status_code == 200

        imp = client.post(
            "/api/enterprise/bank-feed/import-csv",
            json={"csv_text": "date,reference,description,amount,type\n2026-12-04,UPI123,INV-999,500.00,credit"},
        )
        assert imp.status_code == 200
        assert imp.json()["imported"] == 1
        assert client.post("/api/enterprise/bank-feed/auto-reconcile", json={}).status_code == 200

        br2 = client.post("/api/branches", json={"name": "Mumbai Branch", "code": "BOM-01", "gstin": "27AABCU9603R1ZM"})
        assert br2.status_code == 200
        from src.models.product import Product
        prod = Product(company_id=company.id, sku="WIDGET-A", name="Widget A", price=100, gst_rate=18)
        db_session.add(prod)
        db_session.commit()
        assert client.post(
            "/api/enterprise/branch-stocks/adjust",
            json={"branch_id": br.json()["id"], "product_id": prod.id, "quantity_delta": 20},
        ).status_code == 200
        tr = client.post(
            "/api/enterprise/stock-transfers",
            json={"from_branch_id": br.json()["id"], "to_branch_id": br2.json()["id"], "product_id": prod.id, "quantity": 5},
        )
        assert tr.status_code == 200
        stocks = {s["branch_id"]: s["quantity"] for s in client.get("/api/enterprise/branch-stocks").json()["items"]}
        assert stocks[br.json()["id"]] == 15.0
        assert stocks[br2.json()["id"]] == 5.0

        snap = client.post("/api/enterprise/backups/snapshot")
        assert snap.status_code == 200
        assert len(snap.json()["checksum_sha256"]) == 64

        metrics = client.get("/metrics")
        assert metrics.status_code == 200
        assert "glytetech_companies_total" in metrics.text
    finally:
        if orig is not None:
            app.dependency_overrides[get_current_user] = orig
