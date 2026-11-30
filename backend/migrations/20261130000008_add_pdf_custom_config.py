"""Add pdf_custom_config JSONB column to company_profiles."""

from sqlalchemy import text


def up(conn):
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS pdf_custom_config JSONB DEFAULT NULL"))


def down(conn):
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS pdf_custom_config"))
