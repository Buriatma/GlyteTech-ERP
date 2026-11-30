"""Add customer_segment column to buyers for customer/vendor segregations."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text(
        "ALTER TABLE buyers ADD COLUMN IF NOT EXISTS customer_segment VARCHAR(50)"
    ))


def down(conn) -> None:
    conn.execute(text("ALTER TABLE buyers DROP COLUMN IF EXISTS customer_segment"))
