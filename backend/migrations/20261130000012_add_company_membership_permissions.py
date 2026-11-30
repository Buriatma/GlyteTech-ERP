"""Store granular permissions separately for each company membership."""

from sqlalchemy import text


def up(conn):
    conn.execute(text("ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS permissions JSON"))
    conn.execute(text("ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE"))
    conn.execute(text(
        "UPDATE company_memberships AS membership "
        "SET permissions = users.permissions "
        "FROM users WHERE users.id = membership.user_id "
        "AND membership.permissions IS NULL AND users.permissions IS NOT NULL"
    ))


def down(conn):
    conn.execute(text("ALTER TABLE company_memberships DROP COLUMN IF EXISTS is_active"))
    conn.execute(text("ALTER TABLE company_memberships DROP COLUMN IF EXISTS permissions"))
