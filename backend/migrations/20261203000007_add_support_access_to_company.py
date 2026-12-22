"""Add controlled support impersonation consent fields to company_profiles."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS support_access_until TIMESTAMPTZ"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS support_access_scope VARCHAR(24)"))


def down(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS support_access_until"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS support_access_scope"))
