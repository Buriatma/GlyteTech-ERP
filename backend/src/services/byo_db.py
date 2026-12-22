"""Helpers for validating, testing, and initializing Bring-Your-Own PostgreSQL databases."""

from functools import lru_cache
from urllib.parse import urlparse

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from src.core.security import decrypt_value
from src.db.base import Base


# Control-plane / SaaS platform tables that must NEVER be created inside a tenant's BYO DB.
PLATFORM_ONLY_TABLES: frozenset[str] = frozenset(
    {
        "platform_db_shards",
        "platform_storage_buckets",
        "global_settings",
        "subscription_orders",
        "support_tickets",
        "support_ticket_messages",
        "oauth_clients",
        "oauth_authorization_codes",
        "oauth_tokens",
        "oauth_login_codes",
        "api_keys",
    }
)


def _tenant_metadata_tables():
    return [t for t in Base.metadata.sorted_tables if t.name not in PLATFORM_ONLY_TABLES]


def _run_pending_migrations_on_engine(engine) -> int:
    """Apply pending column/schema migrations from backend/migrations/ on a PostgreSQL shard or BYO DB."""
    if engine.dialect.name != "postgresql":
        return 0
    try:
        import migrate as mig_runner
    except Exception:
        return 0

    applied_count = 0
    files = mig_runner.discover_migration_files()
    if not files:
        return 0

    with engine.begin() as conn:
        mig_runner.ensure_migrations_table(conn)
        applied = set(mig_runner.get_applied_migrations(conn))
        for migration_file in files:
            if migration_file.stem in applied:
                continue
            module = mig_runner.load_migration_module(migration_file)
            try:
                with conn.begin_nested():
                    module.up(conn)
            except Exception:
                # If a fresh create_all() already includes the column/table, mark as applied safely.
                pass
            conn.execute(
                text(f"INSERT INTO {mig_runner.MIGRATIONS_TABLE} (name) VALUES (:name) ON CONFLICT (name) DO NOTHING"),
                {"name": migration_file.stem},
            )
            applied_count += 1
    return applied_count


def validate_database_url(raw_url: str) -> str:
    url = raw_url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("postgresql", "postgres", "postgresql+psycopg2", "sqlite"):
        raise ValueError("Database URL must start with postgresql:// or postgres://")
    if parsed.scheme != "sqlite" and not parsed.hostname:
        raise ValueError("Database URL is missing a hostname")
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    return url


def test_database_connection(raw_url: str) -> dict[str, object]:
    url = validate_database_url(raw_url)
    connect_args = {"connect_timeout": 5} if not url.startswith("sqlite") else {}
    engine = create_engine(url, pool_pre_ping=True, connect_args=connect_args)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
            version = None
            if engine.dialect.name == "postgresql":
                version = conn.execute(text("SELECT version()")).scalar()
        return {
            "ok": True,
            "dialect": engine.dialect.name,
            "version": str(version)[:120] if version else engine.dialect.name,
        }
    finally:
        engine.dispose()


def initialize_byo_schema(raw_url: str, company=None, user=None) -> dict[str, object]:
    url = validate_database_url(raw_url)
    connect_args = {"connect_timeout": 10} if not url.startswith("sqlite") else {}
    engine = create_engine(url, pool_pre_ping=True, connect_args=connect_args)
    try:
        tenant_tables = _tenant_metadata_tables()
        Base.metadata.create_all(bind=engine, tables=tenant_tables)
        _run_pending_migrations_on_engine(engine)
        if company is not None:
            Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
            with Session() as byo_sess:
                from src.models.company import CompanyProfile
                from src.models.user import User

                if user is not None and byo_sess.query(User).filter(User.id == user.id).first() is None:
                    byo_sess.add(
                        User(
                            id=user.id,
                            email=user.email,
                            full_name=user.full_name,
                            hashed_password=user.hashed_password,
                            role=user.role,
                            is_active=user.is_active,
                            email_verified_at=user.email_verified_at,
                        )
                    )
                    byo_sess.flush()

                byo_company = byo_sess.query(CompanyProfile).filter(CompanyProfile.id == company.id).first()
                if byo_company is None:
                    byo_company = CompanyProfile(
                        id=company.id,
                        name=company.name,
                        address=company.address,
                        gst=company.gst,
                        email=company.email,
                        phone_number=company.phone_number,
                        plan_tier=company.plan_tier,
                        db_mode="byo",
                    )
                    byo_sess.add(byo_company)
                    byo_sess.flush()
                from src.services.company_accounts import seed_default_cash_account

                seed_default_cash_account(byo_sess, byo_company)
                byo_sess.commit()
        return {
            "ok": True,
            "tables": len(Base.metadata.tables),
        }
    finally:
        engine.dispose()


@lru_cache(maxsize=64)
def get_byo_session_factory(encrypted_url: str) -> sessionmaker:
    raw_url = decrypt_value(encrypted_url)
    url = validate_database_url(raw_url)
    if url.startswith("sqlite"):
        engine = create_engine(url, connect_args={"check_same_thread": False})
    else:
        engine = create_engine(
            url,
            pool_size=3,
            max_overflow=5,
            pool_pre_ping=True,
            pool_recycle=300,
            connect_args={"connect_timeout": 8},
        )
    return sessionmaker(autocommit=False, autoflush=False, bind=engine)


def sync_user_to_tenant_db(company, user) -> bool:
    """Upsert a team member User (+ membership) into the tenant's shard or BYO DB so FKs never fail."""
    if getattr(company, "db_mode", "shared") not in ("byo", "shard"):
        return False
    enc_url = getattr(company, "custom_database_url_enc", None)
    if not enc_url or user is None:
        return False

    from src.models.company_membership import CompanyMembership
    from src.models.user import User

    factory = get_byo_session_factory(enc_url)
    with factory() as tgt:
        existing = tgt.query(User).filter(User.id == user.id).first()
        if existing is None:
            existing_by_email = tgt.query(User).filter(User.email == user.email).first()
            if existing_by_email is None:
                tgt.add(
                    User(
                        id=user.id,
                        email=user.email,
                        full_name=user.full_name,
                        hashed_password=user.hashed_password,
                        role=user.role,
                        is_active=bool(user.is_active),
                        email_verified_at=user.email_verified_at,
                    )
                )
        else:
            existing.full_name = user.full_name
            existing.is_active = bool(user.is_active)
            existing.role = user.role
        tgt.flush()
        has_mem = (
            tgt.query(CompanyMembership)
            .filter(CompanyMembership.user_id == user.id, CompanyMembership.company_id == company.id)
            .first()
        )
        if has_mem is None:
            tgt.add(CompanyMembership(user_id=user.id, company_id=company.id, role=user.role, is_active=True))
        tgt.commit()
    return True


def assign_least_loaded_shard(db, company, user=None) -> bool:
    """Assign a newly created company to the least-loaded active Shared DB shard if shards exist."""
    from datetime import datetime, timezone
    from src.models.company import CompanyProfile
    from src.models.db_shard import PlatformDbShard

    shards = db.query(PlatformDbShard).filter(PlatformDbShard.is_active.is_(True)).order_by(PlatformDbShard.id.asc()).all()
    if not shards:
        return False

    assigned_urls = [
        row[0]
        for row in db.query(CompanyProfile.custom_database_url_enc)
        .filter(CompanyProfile.db_mode.in_(("byo", "shard")))
        .all()
        if row[0]
    ]
    best_shard = None
    best_count = None
    for shard in shards:
        cnt = assigned_urls.count(shard.database_url_enc)
        if shard.max_tenants is not None and cnt >= shard.max_tenants:
            continue
        if best_count is None or cnt < best_count:
            best_shard = shard
            best_count = cnt

    if best_shard is None:
        return False

    raw_url = decrypt_value(best_shard.database_url_enc)
    migrate_and_clean_company_db(db, company, raw_url, owner_user=user, clean_source=False)
    company.db_mode = "shard"
    company.custom_database_url_enc = best_shard.database_url_enc
    company.db_last_checked_at = datetime.now(timezone.utc)
    return True


def migrate_all_active_shards(db) -> list[dict[str, object]]:
    """Run schema initialization/sync across every active PlatformDbShard."""
    from src.models.db_shard import PlatformDbShard

    shards = db.query(PlatformDbShard).filter(PlatformDbShard.is_active.is_(True)).all()
    results: list[dict[str, object]] = []
    for shard in shards:
        try:
            res = initialize_byo_schema(decrypt_value(shard.database_url_enc))
            results.append({"shard_id": shard.id, "name": shard.name, "ok": True, "tables": res["tables"]})
        except Exception as exc:
            results.append({"shard_id": shard.id, "name": shard.name, "ok": False, "error": str(exc)})
    return results


def migrate_and_clean_company_db(
    primary_db,
    company,
    raw_target_url: str,
    owner_user=None,
    *,
    clean_source: bool = True,
) -> dict[str, int]:
    """Copy a tenant's operational records from the shared DB to their BYO/shard DB, and optionally clean the source."""
    from sqlalchemy import inspect as sa_inspect, text
    from src.models.bom import BillOfMaterial
    from src.models.branch import CompanyBranch
    from src.models.buyer import Buyer
    from src.models.company_term import CompanyTerm
    from src.models.company_account import CompanyAccount
    from src.models.company_membership import CompanyMembership
    from src.models.credit_note import CreditNote, CreditNoteItem
    from src.models.delivery_challan import DeliveryChallan, DeliveryChallanItem
    from src.models.enterprise import (
        ApprovalRequest,
        BackupSnapshotLog,
        BankFeedTransaction,
        BranchProductStock,
        BranchStockTransfer,
        InvoiceAuditLog,
    )
    from src.models.expense import Expense
    from src.models.financial_year import FinancialYear
    from src.models.invoice import Invoice, InvoiceItem
    from src.models.invoice_series import InvoiceSeries
    from src.models.job_sheet import JobSheet
    from src.models.journal_entry import JournalEntry
    from src.models.payment import Payment, PaymentInvoiceAllocation
    from src.models.product import Product
    from src.models.product_serial import ProductSerial
    from src.models.production_transaction import ProductionTransaction
    from src.models.purchase_order import PurchaseOrder
    from src.models.quotation import Quotation, QuotationItem
    from src.models.reminder import AmcContract, ReminderLog, ReminderSettings
    from src.models.user import User

    initialize_byo_schema(raw_target_url, company=company, user=owner_user)
    url = validate_database_url(raw_target_url)
    connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {"connect_timeout": 10}
    target_engine = create_engine(url, pool_pre_ping=True, connect_args=connect_args)
    TargetSession = sessionmaker(autocommit=False, autoflush=False, bind=target_engine)

    copied = 0
    cleaned = 0

    # Parent models have `company_id` directly.
    parent_models = [
        FinancialYear,
        InvoiceSeries,
        CompanyAccount,
        CompanyBranch,
        CompanyTerm,
        Buyer,
        Product,
        ProductSerial,
        BillOfMaterial,
        ProductionTransaction,
        BranchProductStock,
        BranchStockTransfer,
        Quotation,
        DeliveryChallan,
        Invoice,
        CreditNote,
        PurchaseOrder,
        Payment,
        Expense,
        JobSheet,
        JournalEntry,
        BankFeedTransaction,
        ApprovalRequest,
        AmcContract,
        ReminderSettings,
        ReminderLog,
        BackupSnapshotLog,
        InvoiceAuditLog,
    ]
    # Child line-item models link via their parent FK column.
    child_specs = [
        (QuotationItem, QuotationItem.quotation_id, Quotation),
        (DeliveryChallanItem, DeliveryChallanItem.challan_id, DeliveryChallan),
        (InvoiceItem, InvoiceItem.invoice_id, Invoice),
        (CreditNoteItem, CreditNoteItem.credit_note_id, CreditNote),
        (PaymentInvoiceAllocation, PaymentInvoiceAllocation.payment_id, Payment),
    ]

    try:
        with TargetSession() as tgt:
            member_rows = (
                primary_db.query(User, CompanyMembership)
                .join(CompanyMembership, CompanyMembership.user_id == User.id)
                .filter(CompanyMembership.company_id == company.id)
                .all()
            )
            for u, mem in member_rows:
                if tgt.query(User).filter(User.id == u.id).first() is None and tgt.query(User).filter(User.email == u.email).first() is None:
                    tgt.add(
                        User(
                            id=u.id,
                            email=u.email,
                            full_name=u.full_name,
                            hashed_password=u.hashed_password,
                            role=u.role,
                            is_active=bool(u.is_active),
                            email_verified_at=u.email_verified_at,
                        )
                    )
                    tgt.flush()
                if tgt.query(CompanyMembership).filter(CompanyMembership.user_id == u.id, CompanyMembership.company_id == company.id).first() is None:
                    tgt.add(CompanyMembership(user_id=u.id, company_id=company.id, role=mem.role, is_active=bool(mem.is_active)))
            tgt.flush()

            parent_ids: dict[type, list[int]] = {}
            for model in parent_models:
                mapper = sa_inspect(model)
                cols = [c.key for c in mapper.column_attrs]
                rows = primary_db.query(model).filter(model.company_id == company.id).all()
                parent_ids[model] = [row.id for row in rows]
                for row in rows:
                    if tgt.query(model).filter(model.id == row.id).first() is None:
                        data = {c: getattr(row, c) for c in cols}
                        tgt.add(model(**data))
                        copied += 1
                tgt.flush()

            for child_model, fk_col, parent_model in child_specs:
                pids = parent_ids.get(parent_model) or []
                if not pids:
                    continue
                mapper = sa_inspect(child_model)
                cols = [c.key for c in mapper.column_attrs]
                rows = primary_db.query(child_model).filter(fk_col.in_(pids)).all()
                for row in rows:
                    if tgt.query(child_model).filter(child_model.id == row.id).first() is None:
                        data = {c: getattr(row, c) for c in cols}
                        tgt.add(child_model(**data))
                        copied += 1
                tgt.flush()

            if not url.startswith("sqlite"):
                for model in [*parent_models, *(c[0] for c in child_specs), User]:
                    tbl = model.__tablename__
                    tgt.execute(
                        text(
                            f"SELECT setval(pg_get_serial_sequence('{tbl}', 'id'), "
                            f"COALESCE((SELECT MAX(id) FROM {tbl}), 1), true)"
                        )
                    )
            tgt.commit()

        if clean_source:
            for child_model, fk_col, parent_model in reversed(child_specs):
                pids = parent_ids.get(parent_model) or []
                if pids:
                    deleted = primary_db.query(child_model).filter(fk_col.in_(pids)).delete(synchronize_session=False)
                    cleaned += int(deleted or 0)
            for model in reversed(parent_models):
                deleted = primary_db.query(model).filter(model.company_id == company.id).delete(synchronize_session=False)
                cleaned += int(deleted or 0)
            primary_db.commit()
    finally:
        target_engine.dispose()

    return {"copied": copied, "cleaned": cleaned}
