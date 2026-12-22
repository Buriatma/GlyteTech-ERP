"""Add per-tenant feature_flags JSON column to company_profiles."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS feature_flags JSON"))


def down(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS feature_flags"))
