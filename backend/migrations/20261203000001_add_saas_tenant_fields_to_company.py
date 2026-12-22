"""Add SaaS tenant-control fields to company_profiles."""

from sqlalchemy import text


_COLUMNS = (
    "is_suspended BOOLEAN NOT NULL DEFAULT FALSE",
    "suspended_reason VARCHAR(255) DEFAULT NULL",
    "plan_tier VARCHAR(32) NOT NULL DEFAULT 'free'",
    "plan_expires_at TIMESTAMPTZ DEFAULT NULL",
    "max_users INTEGER DEFAULT NULL",
    "max_invoices_per_month INTEGER DEFAULT NULL",
    "created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()",
)


def up(conn):
    for col_def in _COLUMNS:
        conn.execute(text(f"ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS {col_def}"))


def down(conn):
    for col_name in (
        "created_at",
        "max_invoices_per_month",
        "max_users",
        "plan_expires_at",
        "plan_tier",
        "suspended_reason",
        "is_suspended",
    ):
        conn.execute(text(f"ALTER TABLE company_profiles DROP COLUMN IF EXISTS {col_name}"))
