"""Add platform_role/permissions to users and allow_glytetech_templates to company_profiles."""

from sqlalchemy import text


def up(conn):
    conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS platform_role VARCHAR(32) DEFAULT NULL"))
    conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS platform_permissions JSONB DEFAULT NULL"))
    conn.execute(
        text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS allow_glytetech_templates BOOLEAN NOT NULL DEFAULT FALSE")
    )


def down(conn):
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS allow_glytetech_templates"))
    conn.execute(text("ALTER TABLE users DROP COLUMN IF EXISTS platform_permissions"))
    conn.execute(text("ALTER TABLE users DROP COLUMN IF EXISTS platform_role"))
