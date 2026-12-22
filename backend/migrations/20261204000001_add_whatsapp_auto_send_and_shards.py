"""Add WhatsApp auto-send toggles on company_profiles and platform_db_shards table."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(
        text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS whatsapp_auto_send_invoice BOOLEAN NOT NULL DEFAULT false")
    )
    conn.execute(
        text("ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS whatsapp_auto_send_receipt BOOLEAN NOT NULL DEFAULT false")
    )
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS platform_db_shards (
                id SERIAL PRIMARY KEY,
                name VARCHAR(120) NOT NULL,
                database_url_enc TEXT NOT NULL,
                is_active BOOLEAN NOT NULL DEFAULT true,
                max_tenants INTEGER,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )


def down(conn) -> None:
    conn.execute(text("DROP TABLE IF EXISTS platform_db_shards"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS whatsapp_auto_send_receipt"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS whatsapp_auto_send_invoice"))
