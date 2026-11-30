"""Create journal_entries table and add technician commission fields to job_sheets."""

from sqlalchemy import text


def up(conn):
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS journal_entries (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                voucher_number VARCHAR(32) NOT NULL,
                entry_type VARCHAR(24) NOT NULL DEFAULT 'journal',
                entry_date VARCHAR(32) NOT NULL,
                debit_account VARCHAR(120) NOT NULL,
                credit_account VARCHAR(120) NOT NULL,
                amount NUMERIC(12, 2) NOT NULL,
                narration TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
            """
        )
    )
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_journal_entries_company_id ON journal_entries (company_id)"))
    conn.execute(text("ALTER TABLE job_sheets ADD COLUMN IF NOT EXISTS technician_name VARCHAR(120)"))
    conn.execute(text("ALTER TABLE job_sheets ADD COLUMN IF NOT EXISTS technician_commission NUMERIC(12, 2) NOT NULL DEFAULT 0"))


def down(conn):
    conn.execute(text("ALTER TABLE job_sheets DROP COLUMN IF EXISTS technician_commission"))
    conn.execute(text("ALTER TABLE job_sheets DROP COLUMN IF EXISTS technician_name"))
    conn.execute(text("DROP TABLE IF EXISTS journal_entries"))
