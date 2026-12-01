"""Create amc_contracts, reminder_settings, and reminder_logs tables."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("""
        CREATE TABLE IF NOT EXISTS amc_contracts (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
            ledger_id INTEGER REFERENCES buyers(id) ON DELETE SET NULL,
            customer_name VARCHAR(255) NOT NULL,
            customer_phone VARCHAR(50),
            customer_email VARCHAR(255),
            contract_title VARCHAR(255) NOT NULL,
            amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
            billing_cycle VARCHAR(30) NOT NULL DEFAULT 'yearly',
            start_date DATE NOT NULL,
            end_date DATE NOT NULL,
            status VARCHAR(30) NOT NULL DEFAULT 'active',
            auto_remind BOOLEAN NOT NULL DEFAULT TRUE,
            notes TEXT,
            last_reminded_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_amc_contracts_company_id ON amc_contracts (company_id)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_amc_contracts_end_date ON amc_contracts (end_date)"))

    conn.execute(text("""
        CREATE TABLE IF NOT EXISTS reminder_settings (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL UNIQUE REFERENCES company_profiles(id) ON DELETE CASCADE,
            enabled BOOLEAN NOT NULL DEFAULT TRUE,
            email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            whatsapp_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            overdue_repeat_days INTEGER NOT NULL DEFAULT 3,
            amc_days_before INTEGER NOT NULL DEFAULT 15,
            daily_run_time VARCHAR(10) NOT NULL DEFAULT '09:00',
            whatsapp_webhook_url TEXT,
            whatsapp_api_token TEXT,
            last_run_at TIMESTAMPTZ,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """))

    conn.execute(text("""
        CREATE TABLE IF NOT EXISTS reminder_logs (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
            reminder_type VARCHAR(30) NOT NULL,
            channel VARCHAR(20) NOT NULL,
            reference_id INTEGER NOT NULL,
            reference_label VARCHAR(255) NOT NULL,
            recipient_name VARCHAR(255) NOT NULL,
            recipient_contact VARCHAR(255),
            amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
            due_date DATE,
            status VARCHAR(30) NOT NULL,
            detail TEXT,
            whatsapp_url TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_reminder_logs_company_id ON reminder_logs (company_id)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_reminder_logs_created_at ON reminder_logs (created_at)"))


def down(conn) -> None:
    conn.execute(text("DROP TABLE IF EXISTS reminder_logs"))
    conn.execute(text("DROP TABLE IF EXISTS reminder_settings"))
    conn.execute(text("DROP TABLE IF EXISTS amc_contracts"))
