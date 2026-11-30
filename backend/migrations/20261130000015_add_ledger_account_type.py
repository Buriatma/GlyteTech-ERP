"""Classify contact ledgers as customers, suppliers, or both."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text(
        "ALTER TABLE buyers ADD COLUMN IF NOT EXISTS account_type VARCHAR(20) NOT NULL DEFAULT 'both'"
    ))


def down(conn) -> None:
    conn.execute(text("ALTER TABLE buyers DROP COLUMN IF EXISTS account_type"))
