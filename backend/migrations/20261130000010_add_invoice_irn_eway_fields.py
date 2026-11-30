"""Add manually supplied e-invoice and e-way bill references to invoices."""

from sqlalchemy import text


def up(conn):
    conn.execute(text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS irn VARCHAR(64)"))
    conn.execute(text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS acknowledgement_number VARCHAR(32)"))
    conn.execute(text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS acknowledgement_date TIMESTAMP"))
    conn.execute(text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS signed_qr_payload TEXT"))
    conn.execute(text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS eway_bill_number VARCHAR(32)"))
    conn.execute(text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS eway_bill_date TIMESTAMP"))


def down(conn):
    conn.execute(text("ALTER TABLE invoices DROP COLUMN IF EXISTS eway_bill_date"))
    conn.execute(text("ALTER TABLE invoices DROP COLUMN IF EXISTS eway_bill_number"))
    conn.execute(text("ALTER TABLE invoices DROP COLUMN IF EXISTS acknowledgement_date"))
    conn.execute(text("ALTER TABLE invoices DROP COLUMN IF EXISTS signed_qr_payload"))
    conn.execute(text("ALTER TABLE invoices DROP COLUMN IF EXISTS acknowledgement_number"))
    conn.execute(text("ALTER TABLE invoices DROP COLUMN IF EXISTS irn"))
