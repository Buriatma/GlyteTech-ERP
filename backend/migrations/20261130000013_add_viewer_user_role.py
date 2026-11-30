"""Add the read-only viewer role for company users."""

from sqlalchemy import text


def up(conn):
    conn.execute(text("ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'viewer'"))


def down(conn):
    # PostgreSQL cannot safely remove an enum value once rows may use it.
    pass
