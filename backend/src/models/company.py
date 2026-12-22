from sqlalchemy import Boolean, CheckConstraint, Column, DateTime, Integer, JSON, Numeric, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import relationship

from src.db.base import Base


class CompanyProfile(Base):
    __tablename__ = "company_profiles"
    __table_args__ = (
        CheckConstraint(
            "default_pdf_paper IN ('a4', 'a5', 'thermal80', 'thermal58')",
            name="ck_company_profiles_default_pdf_paper",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    address = Column(String, nullable=False)
    gst = Column(String, nullable=True)
    pan = Column(String(10), nullable=True)
    tan = Column(String(10), nullable=True)
    cin = Column(String(32), nullable=True)
    # Off by default (#770): deduct TDS on payments to suppliers. Needs a TAN.
    enable_purchase_tds = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    phone_number = Column(String, nullable=True)
    currency_code = Column(String, nullable=True)
    email = Column(String, nullable=True)
    website = Column(String, nullable=True)
    bank_name = Column(String, nullable=True)
    branch_name = Column(String, nullable=True)
    account_name = Column(String, nullable=True)
    account_number = Column(String, nullable=True)
    ifsc_code = Column(String, nullable=True)
    logo_data = Column(Text, nullable=True)
    logo_mime_type = Column(String(50), nullable=True)
    signature_data = Column(Text, nullable=True)
    signature_mime_type = Column(String(50), nullable=True)
    pdf_template = Column(String(32), nullable=False, default="classic_gst", server_default=text("'classic_gst'"))
    pdf_accent_color = Column(String(16), nullable=False, default="#0f766e", server_default=text("'#0f766e'"))
    pdf_custom_config = Column(JSON().with_variant(JSONB(), "postgresql"), nullable=True)
    additional_company_info = Column(Text, nullable=True)
    # server_default so create_all() emits a DB-level default — raw-SQL data
    # migrations (e.g. the company-scope backfill) INSERT without this column.
    show_sku_on_pdf = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # The paper a PDF is laid out for when a print does not pick one: a4, a5,
    # thermal80 or thermal58 (src/services/pdf_paper.py). Emailed and share-link
    # PDFs always use it. server_default for the same reason as show_sku_on_pdf.
    default_pdf_paper = Column(String(16), nullable=False, default="a4", server_default=text("'a4'"))
    # server_default for the same reason as show_sku_on_pdf above.
    eway_enabled = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    # Guidance only, never a block. Rule 138(1) CGST Rules sets Rs 50,000; a State
    # may notify a different intra-state limit, which the company has to check.
    eway_local_threshold = Column(Numeric(12, 2), nullable=False, default=50000, server_default=text("50000"))
    eway_interstate_threshold = Column(Numeric(12, 2), nullable=False, default=50000, server_default=text("50000"))
    eway_always_show_button = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    # Bring-your-own GSTIN lookup key & E-Way Bill GSP credentials
    gstincheck_api_key = Column(String(255), nullable=True)
    eway_gsp_provider = Column(String(64), nullable=True)
    eway_gsp_client_id = Column(String(255), nullable=True)
    eway_gsp_client_secret = Column(String(255), nullable=True)
    eway_portal_username = Column(String(128), nullable=True)
    # Off by default on purpose: switching it on makes printing an invoice mint a
    # publicly reachable share link for it, which is the owner's call to make.
    show_pay_qr_on_invoice = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # Off by default: a tappable upi:// hand-off only goes through cleanly for a
    # registered merchant UPI ID, and only the owner knows whether theirs is one.
    show_upi_pay_button = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # Off by default: TCS (s.394(1)) applies only to sellers of scrap, liquor, minerals,
    # forest produce, motor vehicles and similar goods (#769).
    enable_tcs = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # Allow billing items when stock is 0 or insufficient, letting inventory go negative.
    allow_negative_stock = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    # SaaS tenant control fields (managed by platform super-admin)
    is_suspended = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    suspended_reason = Column(String(255), nullable=True)
    plan_tier = Column(String(32), nullable=False, default="free", server_default=text("'free'"))
    plan_expires_at = Column(DateTime(timezone=True), nullable=True)
    max_users = Column(Integer, nullable=True)
    max_invoices_per_month = Column(Integer, nullable=True)
    allow_glytetech_templates = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    db_mode = Column(String(16), nullable=False, default="shared", server_default=text("'shared'"))
    custom_database_url_enc = Column(Text, nullable=True)
    db_last_checked_at = Column(DateTime(timezone=True), nullable=True)
    feature_flags = Column(JSON, nullable=True)
    support_access_until = Column(DateTime(timezone=True), nullable=True)
    support_access_scope = Column(String(24), nullable=True)
    whatsapp_auto_send_invoice = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    whatsapp_auto_send_receipt = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    storage_mode = Column(String(16), nullable=False, default="shared", server_default=text("'shared'"))
    custom_storage_config_enc = Column(Text, nullable=True)
    storage_last_checked_at = Column(DateTime(timezone=True), nullable=True)
    # Live E-Invoice (IRP / GSP) credentials
    gsp_provider = Column(String(40), nullable=True)
    gsp_username = Column(String(120), nullable=True)
    gsp_password_enc = Column(Text, nullable=True)
    gsp_client_id = Column(String(120), nullable=True)
    gsp_client_secret_enc = Column(Text, nullable=True)
    gsp_sandbox = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    # Maker-Checker Approval Workflow
    maker_checker_enabled = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    approval_threshold_amount = Column(Numeric(14, 2), nullable=False, default=50000, server_default=text("50000"))
    # Enterprise Tenant Security (2FA, IP Allowlist, SSO)
    require_2fa = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    ip_allowlist = Column(Text, nullable=True)
    sso_provider = Column(String(40), nullable=True)
    sso_issuer_url = Column(String(500), nullable=True)
    sso_client_id = Column(String(255), nullable=True)
    sso_client_secret_enc = Column(Text, nullable=True)
    sso_enabled = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    terms = relationship("CompanyTerm", back_populates="company", order_by="CompanyTerm.serial_number", cascade="all, delete-orphan")
