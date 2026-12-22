"""Add global platform SMTP columns to global_settings."""

from sqlalchemy import text


_COLUMNS = (
    "platform_smtp_host VARCHAR(255) DEFAULT NULL",
    "platform_smtp_port INTEGER DEFAULT NULL",
    "platform_smtp_username VARCHAR(255) DEFAULT NULL",
    "platform_smtp_password_enc VARCHAR(500) DEFAULT NULL",
    "platform_smtp_from_email VARCHAR(255) DEFAULT NULL",
    "platform_smtp_from_name VARCHAR(255) DEFAULT NULL",
    "platform_smtp_use_starttls BOOLEAN DEFAULT NULL",
)


def up(conn):
    for col_def in _COLUMNS:
        conn.execute(text(f"ALTER TABLE global_settings ADD COLUMN IF NOT EXISTS {col_def}"))


def down(conn):
    for col_name in (
        "platform_smtp_use_starttls",
        "platform_smtp_from_name",
        "platform_smtp_from_email",
        "platform_smtp_password_enc",
        "platform_smtp_username",
        "platform_smtp_port",
        "platform_smtp_host",
    ):
        conn.execute(text(f"ALTER TABLE global_settings DROP COLUMN IF EXISTS {col_name}"))
