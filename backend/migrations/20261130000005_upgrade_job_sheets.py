"""Add ledger_id, device_pin_password, and items_json to job_sheets."""

from sqlalchemy import text


def up(conn):
    conn.execute(text("ALTER TABLE job_sheets ADD COLUMN IF NOT EXISTS ledger_id INTEGER"))
    conn.execute(text("ALTER TABLE job_sheets ADD COLUMN IF NOT EXISTS device_pin_password VARCHAR(120)"))
    conn.execute(text("ALTER TABLE job_sheets ADD COLUMN IF NOT EXISTS items_json JSONB NOT NULL DEFAULT '[]'::jsonb"))


def down(conn):
    conn.execute(text("ALTER TABLE job_sheets DROP COLUMN IF EXISTS items_json"))
    conn.execute(text("ALTER TABLE job_sheets DROP COLUMN IF EXISTS device_pin_password"))
    conn.execute(text("ALTER TABLE job_sheets DROP COLUMN IF EXISTS ledger_id"))
