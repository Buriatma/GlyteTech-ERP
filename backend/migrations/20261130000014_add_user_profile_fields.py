"""Add personal profile fields to user accounts."""

from sqlalchemy import text


def up(conn):
    conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_number VARCHAR(40)"))
    conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS birthday DATE"))
    conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT"))
    conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_data TEXT"))


def down(conn):
    conn.execute(text("ALTER TABLE users DROP COLUMN IF EXISTS avatar_data"))
    conn.execute(text("ALTER TABLE users DROP COLUMN IF EXISTS address"))
    conn.execute(text("ALTER TABLE users DROP COLUMN IF EXISTS birthday"))
    conn.execute(text("ALTER TABLE users DROP COLUMN IF EXISTS phone_number"))
