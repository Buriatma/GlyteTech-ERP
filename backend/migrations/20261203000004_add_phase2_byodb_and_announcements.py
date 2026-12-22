"""Add Phase 2 BYO DB columns to company_profiles and announcement/maintenance to global_settings."""

from sqlalchemy import text


def up(conn):
    for stmt in (
        "ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS db_mode VARCHAR(16) NOT NULL DEFAULT 'shared'",
        "ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS custom_database_url_enc TEXT DEFAULT NULL",
        "ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS db_last_checked_at TIMESTAMPTZ DEFAULT NULL",
        "ALTER TABLE global_settings ADD COLUMN IF NOT EXISTS announcement_enabled BOOLEAN NOT NULL DEFAULT FALSE",
        "ALTER TABLE global_settings ADD COLUMN IF NOT EXISTS announcement_message TEXT DEFAULT NULL",
        "ALTER TABLE global_settings ADD COLUMN IF NOT EXISTS announcement_level VARCHAR(16) NOT NULL DEFAULT 'info'",
        "ALTER TABLE global_settings ADD COLUMN IF NOT EXISTS maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE",
        "ALTER TABLE global_settings ADD COLUMN IF NOT EXISTS maintenance_message VARCHAR(255) DEFAULT NULL",
    ):
        conn.execute(text(stmt))


def down(conn):
    for stmt in (
        "ALTER TABLE global_settings DROP COLUMN IF EXISTS maintenance_message",
        "ALTER TABLE global_settings DROP COLUMN IF EXISTS maintenance_mode",
        "ALTER TABLE global_settings DROP COLUMN IF EXISTS announcement_level",
        "ALTER TABLE global_settings DROP COLUMN IF EXISTS announcement_message",
        "ALTER TABLE global_settings DROP COLUMN IF EXISTS announcement_enabled",
        "ALTER TABLE company_profiles DROP COLUMN IF EXISTS db_last_checked_at",
        "ALTER TABLE company_profiles DROP COLUMN IF EXISTS custom_database_url_enc",
        "ALTER TABLE company_profiles DROP COLUMN IF EXISTS db_mode",
    ):
        conn.execute(text(stmt))
