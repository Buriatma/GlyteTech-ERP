"""Add platform_storage_buckets, company BYO R2 fields, and company_branches table."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS storage_mode VARCHAR(16) NOT NULL DEFAULT 'shared'"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS custom_storage_config_enc TEXT"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS storage_last_checked_at TIMESTAMPTZ"))
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS platform_storage_buckets (
                id SERIAL PRIMARY KEY,
                name VARCHAR(120) NOT NULL,
                provider VARCHAR(24) NOT NULL DEFAULT 'r2',
                endpoint_url VARCHAR(500) NOT NULL,
                bucket_name VARCHAR(160) NOT NULL,
                access_key_enc TEXT NOT NULL,
                secret_key_enc TEXT NOT NULL,
                region VARCHAR(64) NOT NULL DEFAULT 'auto',
                is_active BOOLEAN NOT NULL DEFAULT true,
                max_mb INTEGER,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS company_branches (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                name VARCHAR(160) NOT NULL,
                code VARCHAR(32) NOT NULL,
                gstin VARCHAR(20),
                address TEXT,
                state_code VARCHAR(8),
                is_default BOOLEAN NOT NULL DEFAULT false,
                is_active BOOLEAN NOT NULL DEFAULT true,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )


def down(conn) -> None:
    conn.execute(text("DROP TABLE IF EXISTS company_branches"))
    conn.execute(text("DROP TABLE IF EXISTS platform_storage_buckets"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS storage_last_checked_at"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS custom_storage_config_enc"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS storage_mode"))
