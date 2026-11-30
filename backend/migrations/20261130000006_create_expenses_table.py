"""Create expenses table for operating expense and overhead tracking."""

from sqlalchemy import text


def up(conn):
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS expenses (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                category VARCHAR(64) NOT NULL DEFAULT 'Other',
                description TEXT NOT NULL,
                amount NUMERIC(12, 2) NOT NULL,
                expense_date VARCHAR(32) NOT NULL,
                payment_mode VARCHAR(32) NOT NULL DEFAULT 'Cash',
                reference_no VARCHAR(64),
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
            """
        )
    )
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_expenses_company_id ON expenses (company_id)"))


def down(conn):
    conn.execute(text("DROP TABLE IF EXISTS expenses"))
