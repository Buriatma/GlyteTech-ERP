"""Add branch_product_stocks table and branch_id column on invoices."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS branch_product_stocks (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                branch_id INTEGER NOT NULL REFERENCES company_branches(id) ON DELETE CASCADE,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                quantity NUMERIC(14,3) NOT NULL DEFAULT 0,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT uq_branch_product_stock UNIQUE (branch_id, product_id)
            )
            """
        )
    )
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_branch_product_stocks_company_id ON branch_product_stocks(company_id)"))
    conn.execute(text("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS branch_id INTEGER REFERENCES company_branches(id) ON DELETE SET NULL"))
