"""Create purchase_orders table for supplier PO tracking."""

from sqlalchemy import text


def up(conn):
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS purchase_orders (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                ledger_id INTEGER,
                po_number VARCHAR(32) NOT NULL,
                supplier_name VARCHAR(160) NOT NULL,
                supplier_phone VARCHAR(40),
                expected_date VARCHAR(32),
                notes TEXT,
                items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                status VARCHAR(32) NOT NULL DEFAULT 'draft',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
            """
        )
    )
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_purchase_orders_company_id ON purchase_orders (company_id)"))


def down(conn):
    conn.execute(text("DROP TABLE IF EXISTS purchase_orders"))
