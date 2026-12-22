"""Add optional CIN (Pvt Ltd Corporate Identification Number) column to company_profiles."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS cin VARCHAR(32)"))
