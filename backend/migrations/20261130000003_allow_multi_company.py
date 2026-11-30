"""Allow multiple companies (max_companies = 10) in global_settings."""

from sqlalchemy import text


def up(conn):
    conn.execute(
        text(
            """
            INSERT INTO global_settings (id, max_companies, created_at, updated_at)
            VALUES (1, 10, NOW(), NOW())
            ON CONFLICT (id) DO UPDATE SET max_companies = GREATEST(global_settings.max_companies, 10), updated_at = NOW()
            """
        )
    )


def down(conn):
    conn.execute(text("UPDATE global_settings SET max_companies = 1, updated_at = NOW() WHERE id = 1"))
