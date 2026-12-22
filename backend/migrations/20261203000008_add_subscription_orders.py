"""Add subscription_orders table for Razorpay & Stripe SaaS billing."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS subscription_orders (
                id SERIAL PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
                provider VARCHAR(24) NOT NULL DEFAULT 'razorpay',
                provider_order_id VARCHAR(120),
                provider_payment_id VARCHAR(120),
                plan_tier VARCHAR(32) NOT NULL,
                billing_cycle VARCHAR(20) NOT NULL DEFAULT 'monthly',
                amount_paise INTEGER NOT NULL DEFAULT 0,
                gst_amount_paise INTEGER NOT NULL DEFAULT 0,
                currency VARCHAR(10) NOT NULL DEFAULT 'INR',
                status VARCHAR(24) NOT NULL DEFAULT 'created',
                paid_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )


def down(conn) -> None:
    conn.execute(text("DROP TABLE IF EXISTS subscription_orders"))
