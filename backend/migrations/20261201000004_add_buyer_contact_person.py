"""Add contact_person column to buyers."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("ALTER TABLE buyers ADD COLUMN IF NOT EXISTS contact_person VARCHAR(255)"))


def down(conn) -> None:
    conn.execute(text("ALTER TABLE buyers DROP COLUMN IF EXISTS contact_person"))
