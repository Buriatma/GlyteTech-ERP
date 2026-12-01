"""Add visit schedule columns to amc_contracts."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("ALTER TABLE amc_contracts ADD COLUMN IF NOT EXISTS next_visit_date DATE"))
    conn.execute(text("ALTER TABLE amc_contracts ADD COLUMN IF NOT EXISTS next_visit_time VARCHAR(10)"))
    conn.execute(text("ALTER TABLE amc_contracts ADD COLUMN IF NOT EXISTS visit_frequency VARCHAR(30) NOT NULL DEFAULT 'none'"))
    conn.execute(text("ALTER TABLE amc_contracts ADD COLUMN IF NOT EXISTS visit_notes TEXT"))
    conn.execute(text("ALTER TABLE amc_contracts ADD COLUMN IF NOT EXISTS last_visit_at DATE"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_amc_contracts_next_visit_date ON amc_contracts (next_visit_date)"))


def down(conn) -> None:
    conn.execute(text("DROP INDEX IF EXISTS ix_amc_contracts_next_visit_date"))
    conn.execute(text("ALTER TABLE amc_contracts DROP COLUMN IF EXISTS last_visit_at"))
    conn.execute(text("ALTER TABLE amc_contracts DROP COLUMN IF EXISTS visit_notes"))
    conn.execute(text("ALTER TABLE amc_contracts DROP COLUMN IF EXISTS visit_frequency"))
    conn.execute(text("ALTER TABLE amc_contracts DROP COLUMN IF EXISTS next_visit_time"))
    conn.execute(text("ALTER TABLE amc_contracts DROP COLUMN IF EXISTS next_visit_date"))
