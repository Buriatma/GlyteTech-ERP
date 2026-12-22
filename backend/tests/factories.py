"""Declarative schema-aligned test factories matching live SQLAlchemy models."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy.orm import Session

from src.core.security import get_password_hash
from src.models.billing import SubscriptionOrder
from src.models.buyer import Buyer
from src.models.company import CompanyProfile
from src.models.product import Product
from src.models.user import User, UserRole
from src.services.company_access import add_membership
from src.services.company_accounts import seed_default_cash_account


def create_user(
    db: Session,
    *,
    email: str = "factory-user@example.com",
    full_name: str = "Factory User",
    password: str = "StrongPass#123",
    role: UserRole = UserRole.admin,
    verified: bool = True,
    platform_role: str | None = None,
) -> User:
    user = User(
        email=email,
        full_name=full_name,
        hashed_password=get_password_hash(password),
        role=role,
        is_active=True,
        email_verified_at=datetime.now(timezone.utc) if verified else None,
        platform_role=platform_role,
    )
    db.add(user)
    db.flush()
    return user


def create_company(
    db: Session,
    *,
    name: str = "Factory Demo Pvt Ltd",
    address: str = "Mumbai, Maharashtra",
    gst: str | None = "27AABCU9603R1ZM",
    plan_tier: str = "enterprise",
) -> CompanyProfile:
    company = CompanyProfile(
        name=name,
        address=address,
        gst=gst,
        plan_tier=plan_tier,
    )
    db.add(company)
    db.flush()
    return company


def create_buyer(
    db: Session,
    company: CompanyProfile,
    *,
    name: str = "Factory Buyer",
    address: str = "Mumbai",
    gst: str | None = "27AABCU9603R1ZM",
    phone_number: str = "9876543210",
) -> Buyer:
    buyer = Buyer(
        company_id=company.id,
        name=name,
        address=address,
        gst=gst,
        phone_number=phone_number,
    )
    db.add(buyer)
    db.flush()
    return buyer


def create_product(
    db: Session,
    company: CompanyProfile,
    *,
    sku: str | None = None,
    name: str = "Factory Product",
    price: Decimal = Decimal("100.00"),
    gst_rate: Decimal = Decimal("18.00"),
) -> Product:
    prod = Product(
        company_id=company.id,
        sku=sku or f"SKU-{company.id}",
        name=name,
        price=price,
        gst_rate=gst_rate,
    )
    db.add(prod)
    db.flush()
    return prod


def create_subscription_order(
    db: Session,
    company: CompanyProfile,
    *,
    provider: str = "razorpay",
    provider_order_id: str = "order_factory_1",
    plan_tier: str = "pro",
    billing_cycle: str = "monthly",
    amount_paise: int = 58882,
    gst_amount_paise: int = 8982,
    status: str = "created",
) -> SubscriptionOrder:
    order = SubscriptionOrder(
        company_id=company.id,
        provider=provider,
        provider_order_id=provider_order_id,
        plan_tier=plan_tier,
        billing_cycle=billing_cycle,
        amount_paise=amount_paise,
        gst_amount_paise=gst_amount_paise,
        currency="INR",
        status=status,
    )
    db.add(order)
    db.flush()
    return order


def seed_tenant(
    db: Session,
    *,
    email: str,
    company_name: str,
    gst: str = "27AABCU9603R1ZM",
) -> tuple[User, CompanyProfile, Buyer, Product]:
    user = create_user(db, email=email, full_name=company_name)
    company = create_company(db, name=company_name, gst=gst)
    add_membership(db, user, company, UserRole.admin)
    user.active_company_id = company.id
    seed_default_cash_account(db, company)
    buyer = create_buyer(db, company, name=f"Buyer {company_name}")
    product = create_product(db, company, name="Audit Item")
    db.commit()
    return user, company, buyer, product
