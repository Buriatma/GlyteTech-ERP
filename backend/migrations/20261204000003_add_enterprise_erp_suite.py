"""Add GSP/IRP, Maker-Checker Approvals, Tenant Security (2FA/SSO/IP), Bank Feed Reconciliation, Branch Stock Transfers, and DR Backups."""

from sqlalchemy import text


def up(conn) -> None:
    # CompanyProfile: GSP/IRP, Maker-Checker, Enterprise Security
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS gsp_provider VARCHAR(40)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS gsp_username VARCHAR(120)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS gsp_password_enc TEXT"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS gsp_client_id VARCHAR(120)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS gsp_client_secret_enc TEXT"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS gsp_sandbox BOOLEAN NOT NULL DEFAULT true"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS maker_checker_enabled BOOLEAN NOT NULL DEFAULT false"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS approval_threshold_amount NUMERIC(14,2) NOT NULL DEFAULT 50000"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS require_2fa BOOLEAN NOT NULL DEFAULT false"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS ip_allowlist TEXT"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS sso_provider VARCHAR(40)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS sso_issuer_url VARCHAR(500)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS sso_client_id VARCHAR(255)"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS sso_client_secret_enc TEXT"))
    conn.execute(text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS sso_enabled BOOLEAN NOT NULL DEFAULT false"))

    # User: TOTP 2FA
    conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT"))
    conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT false"))

    # Maker-Checker Approvals
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS approval_requests (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                entity_type VARCHAR(40) NOT NULL,
                entity_id INTEGER,
                entity_label VARCHAR(160) NOT NULL,
                amount NUMERIC(14,2) NOT NULL DEFAULT 0,
                status VARCHAR(24) NOT NULL DEFAULT 'pending',
                requested_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                review_note TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                reviewed_at TIMESTAMPTZ
            )
            """
        )
    )
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_approval_requests_company_id ON approval_requests(company_id)"))

    # Bank Feed Reconciliation
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS bank_feed_transactions (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                account_id INTEGER REFERENCES company_accounts(id) ON DELETE SET NULL,
                txn_date DATE NOT NULL,
                reference_number VARCHAR(120),
                description VARCHAR(500) NOT NULL,
                amount NUMERIC(14,2) NOT NULL,
                txn_type VARCHAR(16) NOT NULL DEFAULT 'credit',
                source VARCHAR(24) NOT NULL DEFAULT 'csv',
                matched_invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
                matched_payment_id INTEGER REFERENCES payments(id) ON DELETE SET NULL,
                status VARCHAR(24) NOT NULL DEFAULT 'unmatched',
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_bank_feed_transactions_company_id ON bank_feed_transactions(company_id)"))

    # Branch Stock Transfers
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS branch_stock_transfers (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                from_branch_id INTEGER NOT NULL REFERENCES company_branches(id) ON DELETE CASCADE,
                to_branch_id INTEGER NOT NULL REFERENCES company_branches(id) ON DELETE CASCADE,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                quantity NUMERIC(14,3) NOT NULL,
                notes VARCHAR(300),
                status VARCHAR(24) NOT NULL DEFAULT 'completed',
                created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_branch_stock_transfers_company_id ON branch_stock_transfers(company_id)"))

    # DR Backup Snapshots
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS backup_snapshot_logs (
                id SERIAL PRIMARY KEY,
                company_id INTEGER REFERENCES company_profiles(id) ON DELETE SET NULL,
                storage_target VARCHAR(24) NOT NULL DEFAULT 'r2',
                object_key VARCHAR(500) NOT NULL,
                size_bytes BIGINT NOT NULL DEFAULT 0,
                status VARCHAR(24) NOT NULL DEFAULT 'completed',
                checksum_sha256 VARCHAR(64),
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
