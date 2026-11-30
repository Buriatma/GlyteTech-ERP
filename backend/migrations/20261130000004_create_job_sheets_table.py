"""Create job_sheets table for computer and laptop repair tracking."""

from sqlalchemy import text


def up(conn):
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS job_sheets (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                job_number VARCHAR(32) NOT NULL,
                customer_name VARCHAR(160) NOT NULL,
                customer_phone VARCHAR(40),
                device_type VARCHAR(48) NOT NULL DEFAULT 'Laptop',
                brand_model VARCHAR(160) NOT NULL,
                serial_number VARCHAR(100),
                accessories VARCHAR(240),
                reported_issue TEXT NOT NULL,
                diagnosis_notes TEXT,
                estimated_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
                advance_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
                status VARCHAR(32) NOT NULL DEFAULT 'received',
                promised_date VARCHAR(32),
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
            """
        )
    )
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_job_sheets_company_id ON job_sheets (company_id)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_job_sheets_status ON job_sheets (status)"))


def down(conn):
    conn.execute(text("DROP TABLE IF EXISTS job_sheets"))
