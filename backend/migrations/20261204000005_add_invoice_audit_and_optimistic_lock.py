"""Add invoice_audit_logs table and version/updated_at optimistic lock columns on invoices."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1"))
    conn.execute(text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now()"))
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS invoice_audit_logs (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                previous_status VARCHAR(32),
                new_status VARCHAR(32) NOT NULL,
                ip_address VARCHAR(64),
                notes VARCHAR(300),
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_invoice_audit_logs_invoice_id ON invoice_audit_logs(invoice_id)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_invoice_audit_logs_company_id ON invoice_audit_logs(company_id)"))
