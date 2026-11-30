"""Add JSON permissions column to users table."""

from sqlalchemy import text


def up(conn):
    conn.execute(
        text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSONB DEFAULT NULL"
        )
    )


def down(conn):
    conn.execute(text("ALTER TABLE users DROP COLUMN IF EXISTS permissions"))
