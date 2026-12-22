"""Add per-company GSTIN lookup API key and E-Way Bill GSP credential columns."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS gstincheck_api_key VARCHAR(255)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS eway_gsp_provider VARCHAR(64)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS eway_gsp_client_id VARCHAR(255)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS eway_gsp_client_secret VARCHAR(255)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS eway_portal_username VARCHAR(128)"))
