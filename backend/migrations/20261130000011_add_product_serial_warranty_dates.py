"""Record warranty dates on tracked physical units."""

from sqlalchemy import text


def up(conn):
    conn.execute(text("ALTER TABLE product_serials ADD COLUMN IF NOT EXISTS warranty_start_date DATE"))
    conn.execute(text("ALTER TABLE product_serials ADD COLUMN IF NOT EXISTS warranty_expiry_date DATE"))


def down(conn):
    conn.execute(text("ALTER TABLE product_serials DROP COLUMN IF EXISTS warranty_expiry_date"))
    conn.execute(text("ALTER TABLE product_serials DROP COLUMN IF EXISTS warranty_start_date"))
