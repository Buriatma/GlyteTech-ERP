from datetime import datetime, timezone
from decimal import Decimal
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from src.db.base import Base
from src.models.buyer import Buyer
from src.models.company import CompanyProfile
from src.models.invoice import Invoice, InvoiceItem
from src.models.product import Product
from src.models.user import User, UserRole
from src.services.byo_db import migrate_and_clean_company_db


def test_migrate_and_clean_copies_parent_and_child_records_without_company_id_crash(tmp_path):
    src_engine = create_engine(f"sqlite:///{tmp_path / 'src.db'}", connect_args={"check_same_thread": False})
    tgt_path = tmp_path / "tgt.db"
    tgt_url = f"sqlite:///{tgt_path}"
    Base.metadata.create_all(bind=src_engine)
    SrcSession = sessionmaker(bind=src_engine)

    with SrcSession() as src:
        user = User(
            email="owner@example.com",
            full_name="Owner",
            hashed_password="x",
            role=UserRole.admin,
            email_verified_at=datetime.now(timezone.utc),
        )
        src.add(user)
        src.flush()

        company = CompanyProfile(name="Acme Test", address="Mumbai", gst="27ABCDE1234F1Z5", phone_number="9999999999")
        src.add(company)
        src.flush()

        buyer = Buyer(company_id=company.id, name="Buyer 1", address="Mumbai", phone_number="9999999999")
        product = Product(company_id=company.id, sku="WID-001", name="Widget", price=Decimal("100.00"), gst_rate=Decimal("18.00"))
        src.add_all([buyer, product])
        src.flush()

        inv = Invoice(
            company_id=company.id,
            invoice_number="INV-001",
            ledger_id=buyer.id,
            created_by=user.id,
            taxable_amount=Decimal("100.00"),
            total_tax_amount=Decimal("18.00"),
            total_amount=Decimal("118.00"),
        )
        src.add(inv)
        src.flush()

        item = InvoiceItem(
            invoice_id=inv.id,
            product_id=product.id,
            quantity=Decimal("1.000"),
            unit_price=Decimal("100.00"),
            gst_rate=Decimal("18.00"),
            taxable_amount=Decimal("100.00"),
            tax_amount=Decimal("18.00"),
            line_total=Decimal("118.00"),
        )
        src.add(item)
        src.commit()

        stats = migrate_and_clean_company_db(src, company, tgt_url, owner_user=user, clean_source=False)
        assert stats["copied"] >= 4
        assert stats["cleaned"] == 0
        # Source records remain untouched when clean_source=False
        assert src.query(Invoice).count() == 1
        assert src.query(InvoiceItem).count() == 1

    tgt_engine = create_engine(tgt_url, connect_args={"check_same_thread": False})
    TgtSession = sessionmaker(bind=tgt_engine)
    with TgtSession() as tgt:
        assert tgt.query(CompanyProfile).count() == 1
        assert tgt.query(Invoice).count() == 1
        assert tgt.query(InvoiceItem).count() == 1
        # Verify platform-only SaaS tables are NOT created inside a tenant's BYO/shard DB
        from sqlalchemy import inspect as sa_inspect
        from src.services.byo_db import PLATFORM_ONLY_TABLES

        tgt_tables = set(sa_inspect(tgt_engine).get_table_names())
        assert not (tgt_tables & PLATFORM_ONLY_TABLES)
    src_engine.dispose()
    tgt_engine.dispose()
