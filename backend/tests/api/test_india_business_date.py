"""Business dates must follow India even while the UTC server is still yesterday."""

from datetime import date, datetime, timezone

import pytest

from src.api.routes import analytics, dashboard, invoices
from src.services import analytics_reports, gst_tax_service, invoice_payments, tds_allocations
from tests.api.test_invoice_dues_allocations import (
    _add_inventory,
    _create_invoice,
    _create_ledger,
    _create_product,
)


def _freeze_utc(monkeypatch, instant):
    class UTCDate(date):
        @classmethod
        def today(cls):
            return instant.date()

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)

    # Model the UTC server independently of the clock used by india_today().
    for module in (analytics, dashboard, invoices, analytics_reports, invoice_payments, tds_allocations):
        monkeypatch.setattr(module, "date", UTCDate)
    monkeypatch.setattr(gst_tax_service, "datetime", Clock)


def _bill(client, *, due_date, invoice_date="2026-11-30", amount=100):
    ledger = _create_ledger(client)
    product = _create_product(client)
    _add_inventory(client, product)
    invoice = _create_invoice(client, ledger, product, amount, due_date, invoice_date)
    return product, invoice


@pytest.mark.parametrize("instant,days_overdue", [
    (datetime(2026, 11, 30, 18, 29, 59, tzinfo=timezone.utc), 0),
    (datetime(2026, 11, 30, 18, 30, tzinfo=timezone.utc), 1),
    (datetime(2026, 11, 30, 19, tzinfo=timezone.utc), 1),
])
@pytest.mark.parametrize("has_due_date", [True, False])
def test_dues_and_dashboard_agree_at_indian_midnight(client, monkeypatch, instant, days_overdue, has_due_date):
    _freeze_utc(monkeypatch, instant)
    _, invoice = _bill(client, due_date="2026-11-30" if has_due_date else None)

    ageing = client.get("/api/invoices/dues/ageing")
    assert ageing.status_code == 200, ageing.text
    body = ageing.json()
    assert body["as_of_date"] == gst_tax_service.india_today().isoformat()
    buckets = {bucket["key"]: bucket for bucket in body["buckets"]}
    key = "1_30" if days_overdue else "not_yet_due"
    assert buckets[key]["invoice_count"] == 1
    assert buckets[key]["total_remaining"] == 100

    dues = client.get("/api/invoices/dues")
    assert dues.status_code == 200, dues.text
    item = next(item for item in dues.json()["items"] if item["id"] == invoice["id"])
    assert item["due_in_days"] == -days_overdue

    metrics = client.get("/api/dashboard/metrics")
    assert metrics.status_code == 200, metrics.text
    assert metrics.json()["receivables"]["overdue_count"] == days_overdue
    assert metrics.json()["receivables"]["overdue_amount"] == 100 * days_overdue


def test_dashboard_month_rolls_over_at_indian_midnight(client, monkeypatch):
    _freeze_utc(monkeypatch, datetime(2026, 11, 30, 19, tzinfo=timezone.utc))
    product, first = _bill(client, due_date="2026-11-30", amount=100)
    _create_invoice(client, first["ledger_id"], product, 200, "2026-12-01", "2026-12-01")

    metrics = client.get("/api/dashboard/metrics")
    assert metrics.status_code == 200, metrics.text
    assert metrics.json()["sales"]["this_month_sales"] == 200


def test_analytics_fallback_period_uses_indian_date(db_session, monkeypatch):
    _freeze_utc(monkeypatch, datetime(2026, 11, 30, 19, tzinfo=timezone.utc))
    period = analytics._resolve_period(
        db_session, company_id=999, financial_year_id=None, from_date=None, to_date=None
    )
    assert period.to_date == date(2026, 12, 1)
    assert period.from_date == date(2026, 1, 1)


@pytest.mark.parametrize("payment_day,expected", [
    (None, date(2026, 12, 1)),
    (date(2026, 11, 15), date(2026, 11, 15)),
])
def test_tds_default_date_preserves_explicit_payment_date(monkeypatch, payment_day, expected):
    _freeze_utc(monkeypatch, datetime(2026, 11, 30, 19, tzinfo=timezone.utc))
    assert tds_allocations.deduction_date(None, payment_day) == expected


def test_product_velocity_counts_days_in_india(client, monkeypatch):
    _freeze_utc(monkeypatch, datetime(2026, 11, 30, 19, tzinfo=timezone.utc))
    product, _ = _bill(client, due_date="2026-11-30")
    report = client.get(
        f"/api/analytics/product-performance/{product}",
        params={"from_date": "2026-11-01", "to_date": "2026-12-31"},
    )
    assert report.status_code == 200, report.text
    assert report.json()["velocity"]["elapsed_days"] == 31
