"""Add allow_negative_stock column to company_profiles."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text(
        "ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS allow_negative_stock BOOLEAN NOT NULL DEFAULT FALSE"
    ))


def down(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS allow_negative_stock"))
