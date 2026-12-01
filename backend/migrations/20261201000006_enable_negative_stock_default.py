"""Enable allow_negative_stock by default so out-of-stock billing works immediately."""

from sqlalchemy import text


def up(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles ALTER COLUMN allow_negative_stock SET DEFAULT TRUE"))
    conn.execute(text("UPDATE company_profiles SET allow_negative_stock = TRUE WHERE allow_negative_stock = FALSE"))


def down(conn) -> None:
    conn.execute(text("ALTER TABLE company_profiles ALTER COLUMN allow_negative_stock SET DEFAULT FALSE"))
