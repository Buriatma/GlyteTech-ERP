"""Add PDF template, accent color, and signature fields to company_profiles."""

from sqlalchemy import text


def up(conn):
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS pdf_template VARCHAR(32) NOT NULL DEFAULT 'classic_gst'"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS pdf_accent_color VARCHAR(16) NOT NULL DEFAULT '#0f766e'"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS signature_data TEXT DEFAULT NULL"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS signature_mime_type VARCHAR(50) DEFAULT NULL"))


def down(conn):
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS signature_mime_type"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS signature_data"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS pdf_accent_color"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS pdf_template"))
