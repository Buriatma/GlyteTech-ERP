"""Store company-scoped audit events for important business changes."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("""
        CREATE TABLE IF NOT EXISTS audit_logs (
            id SERIAL PRIMARY KEY,
            company_id INTEGER REFERENCES company_profiles(id) ON DELETE SET NULL,
            actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            action VARCHAR(20) NOT NULL,
            entity_type VARCHAR(40) NOT NULL,
            entity_id INTEGER,
            summary VARCHAR(240) NOT NULL,
            changes JSON NOT NULL DEFAULT '{}'::json,
            created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
    """))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_company_created ON audit_logs(company_id, created_at)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_company_id ON audit_logs(company_id)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_actor_user_id ON audit_logs(actor_user_id)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_created_at ON audit_logs(created_at)"))


def down(conn) -> None:
    conn.execute(text("DROP TABLE IF EXISTS audit_logs"))
