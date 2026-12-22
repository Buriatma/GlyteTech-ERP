"""Add support_tickets and support_ticket_messages tables."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS support_tickets (
                id SERIAL PRIMARY KEY,
                company_id INTEGER REFERENCES company_profiles(id) ON DELETE SET NULL,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                assigned_to_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                subject VARCHAR(200) NOT NULL,
                category VARCHAR(40) NOT NULL DEFAULT 'technical',
                priority VARCHAR(20) NOT NULL DEFAULT 'normal',
                status VARCHAR(30) NOT NULL DEFAULT 'open',
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                resolved_at TIMESTAMPTZ
            )
            """
        )
    )
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS support_ticket_messages (
                id SERIAL PRIMARY KEY,
                ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
                sender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                sender_type VARCHAR(20) NOT NULL DEFAULT 'tenant',
                message TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )


def down(conn) -> None:
    conn.execute(text("DROP TABLE IF EXISTS support_ticket_messages"))
    conn.execute(text("DROP TABLE IF EXISTS support_tickets"))
