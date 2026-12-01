"""Pin UTC and India separately at financial-year and number-format boundaries."""

from datetime import date, datetime, timezone

import pytest

from src.api.routes import company
from src.models.financial_year import FinancialYear
from src.models.invoice_series import InvoiceSeries
from src.services import gst_tax_service, series


def _freeze_utc(monkeypatch, instant):
    class UTCDate(date):
        @classmethod
        def today(cls):
            return instant.date()

    class Clock(datetime):
        @classmethod
        def utcnow(cls):
            return instant.replace(tzinfo=None)

        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)

    monkeypatch.setattr(company, "date", UTCDate)
    monkeypatch.setattr(series, "datetime", Clock)
    monkeypatch.setattr(gst_tax_service, "datetime", Clock)


@pytest.mark.parametrize("instant,expected_label,start_year", [
    (datetime(2027, 3, 31, 18, 29, 59, tzinfo=timezone.utc), "2026-27", 2026),
    (datetime(2027, 3, 31, 18, 30, tzinfo=timezone.utc), "2027-28", 2027),
    (datetime(2027, 3, 31, 19, tzinfo=timezone.utc), "2027-28", 2027),
])
def test_new_company_seeds_indian_financial_year(client, db_session, monkeypatch, instant, expected_label, start_year):
    _freeze_utc(monkeypatch, instant)
    response = client.post("/api/company/companies", json={
        "name": "Boundary Business", "address": "", "gst": "", "phone_number": "",
        "email": "", "website": "", "bank_name": "", "branch_name": "",
        "account_name": "", "account_number": "", "ifsc_code": "", "currency_code": "INR",
    })
    assert response.status_code == 200, response.text
    company_id = response.json()["id"]
    fy = db_session.query(FinancialYear).filter(FinancialYear.company_id == company_id).one()
    assert fy.label == expected_label
    assert fy.start_date == date(start_year, 4, 1)
    assert fy.end_date == date(start_year + 1, 3, 31)
    assert fy.is_active
    assert db_session.query(InvoiceSeries).filter(
        InvoiceSeries.company_id == company_id, InvoiceSeries.financial_year_id == fy.id
    ).count() > 0


@pytest.mark.parametrize("instant,year_format,invoice_date,expected", [
    (datetime(2027, 12, 31, 18, 29, 59, tzinfo=timezone.utc), "MM-YYYY", None, "INV-12-2027-001"),
    (datetime(2027, 12, 31, 18, 30, tzinfo=timezone.utc), "MM-YYYY", None, "INV-01-2028-001"),
    (datetime(2027, 12, 31, 19, tzinfo=timezone.utc), "MM-YYYY", None, "INV-01-2028-001"),
    (datetime(2027, 6, 30, 19, tzinfo=timezone.utc), "MM-YYYY", None, "INV-07-2027-001"),
    (datetime(2027, 12, 31, 19, tzinfo=timezone.utc), "YYYY", None, "INV-2028-001"),
    (datetime(2027, 12, 31, 19, tzinfo=timezone.utc), "MM-YYYY", date(2027, 12, 20), "INV-12-2027-001"),
    (datetime(2027, 12, 31, 19, tzinfo=timezone.utc), "YYYY", date(2027, 12, 20), "INV-2027-001"),
])
def test_number_fallback_uses_indian_date(monkeypatch, instant, year_format, invoice_date, expected):
    _freeze_utc(monkeypatch, instant)
    config = InvoiceSeries(
        prefix="INV", separator="-", pad_digits=3, suffix="",
        include_year=True, year_format=year_format,
    )
    assert series._format_number(config, 1, None, invoice_date) == expected


@pytest.mark.parametrize("year_format,expected", [("FY", "INV-2026-27-001"), ("YYYY", "INV-2026-001")])
def test_number_preserves_configured_financial_year(monkeypatch, year_format, expected):
    _freeze_utc(monkeypatch, datetime(2027, 12, 31, 19, tzinfo=timezone.utc))
    config = InvoiceSeries(
        prefix="INV", separator="-", pad_digits=3, suffix="",
        include_year=True, year_format=year_format,
    )
    fy = FinancialYear(label="2026-27", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31))
    assert series._format_number(config, 1, fy) == expected
