"""#1251: a flat line discount larger than the line amount is refused, not capped.

Capping it saved a ₹0 bill with a real invoice number and a stored ``discount_value``
that no longer matched what came off the line. A percentage over 100 was already a
422; a flat amount over the line amount before GST is now a 400 that names the line.
"""

import pytest

from src.services.gst_tax_service import india_today
from tests.api.quotation_helpers import create_ledger, create_product, ok, seed_company

TODAY = india_today()


@pytest.fixture
def shop(client):
    seed_company(client)
    buyer = create_ledger(client, "Demo Customer")
    widget = create_product(client, "DEMO-WID", name="Demo Widget", price=100)
    return {"buyer": buyer["id"], "widget": widget["id"]}


def _line(shop, *, quantity=1, unit_price=100, **discount):
    return {"product_id": shop["widget"], "quantity": quantity, "unit_price": unit_price, **discount}


def _invoice_body(shop, *lines, **extra):
    return {
        "ledger_id": shop["buyer"],
        "voucher_type": "sales",
        "invoice_date": TODAY.isoformat(),
        "items": list(lines) or [_line(shop)],
        **extra,
    }


def _stock(client):
    return client.get("/api/products/with-inventory?search=Demo Widget").json()["items"][0]["current_stock"]


def _flat(value):
    return {"discount_type": "net", "discount_value": value}


class TestInvoice:
    def test_a_flat_discount_over_the_line_amount_is_refused(self, client, shop):
        """The issue's own example: 1 x ₹100 with ₹500 off."""
        response = client.post("/api/invoices/", json=_invoice_body(shop, _line(shop, **_flat(500))))

        assert response.status_code == 400, response.text
        assert response.json()["detail"] == (
            "The discount on Demo Widget (₹500.00) can't be more than the line amount (₹100.00)."
        )
        assert client.get("/api/invoices/").json()["items"] == []
        assert _stock(client) == 100

    def test_the_line_amount_is_quantity_times_price(self, client, shop):
        response = client.post("/api/invoices/", json=_invoice_body(shop, _line(shop, quantity=3, **_flat(300.01))))

        assert response.status_code == 400, response.text
        assert "the line amount (₹300.00)" in response.json()["detail"]

    def test_a_flat_discount_equal_to_the_line_amount_is_kept(self, client, shop):
        invoice = ok(client.post("/api/invoices/", json=_invoice_body(shop, _line(shop, **_flat(100)))))

        assert invoice["items"][0]["taxable_amount"] == 0
        assert invoice["items"][0]["discount_value"] == 100
        assert invoice["total_amount"] == 0

    def test_a_flat_discount_within_the_line_amount_is_kept(self, client, shop):
        invoice = ok(client.post("/api/invoices/", json=_invoice_body(shop, _line(shop, **_flat(25)))))

        assert invoice["items"][0]["taxable_amount"] == 75
        assert invoice["total_amount"] == 88.5

    def test_with_price_including_gst_the_line_amount_is_before_gst(self, client, shop):
        """₹118 incl. 18% is ₹100 before GST, so ₹100 off fits and ₹101 does not."""
        refused = client.post(
            "/api/invoices/",
            json=_invoice_body(shop, _line(shop, unit_price=118, **_flat(101)), tax_inclusive=True),
        )
        assert refused.status_code == 400, refused.text
        assert "the line amount (₹100.00)" in refused.json()["detail"]

        invoice = ok(client.post(
            "/api/invoices/",
            json=_invoice_body(shop, _line(shop, unit_price=118, **_flat(100)), tax_inclusive=True),
        ))
        assert invoice["total_amount"] == 0

    def test_one_bad_line_refuses_the_whole_bill(self, client, shop):
        response = client.post(
            "/api/invoices/",
            json=_invoice_body(shop, _line(shop, **_flat(10)), _line(shop, unit_price=50, **_flat(60))),
        )

        assert response.status_code == 400, response.text
        assert "the line amount (₹50.00)" in response.json()["detail"]
        assert client.get("/api/invoices/").json()["items"] == []
        assert _stock(client) == 100

    def test_an_edit_that_raises_the_discount_past_the_line_is_refused(self, client, shop):
        original = ok(client.post("/api/invoices/", json=_invoice_body(shop, _line(shop, **_flat(10)))))

        response = client.put(
            f"/api/invoices/{original['id']}",
            json=_invoice_body(shop, _line(shop, **_flat(500))),
        )

        assert response.status_code == 400, response.text
        assert client.get(f"/api/invoices/{original['id']}").json() == original
        assert _stock(client) == 99

    def test_a_bill_discount_over_the_subtotal_is_still_refused(self, client, shop):
        response = client.post("/api/invoices/", json=_invoice_body(shop, **_flat(500)))

        assert response.status_code == 400, response.text
        assert response.json()["detail"] == "The discount (₹500.00) is more than the subtotal (₹100.00)."


class TestQuotation:
    def test_a_flat_discount_over_the_line_amount_is_refused(self, client, shop):
        response = client.post("/api/quotations/", json={
            "document_type": "quotation",
            "ledger_id": shop["buyer"],
            "items": [_line(shop, **_flat(500))],
        })

        assert response.status_code == 400, response.text
        assert response.json()["detail"] == (
            "The discount on Demo Widget (₹500.00) can't be more than the line amount (₹100.00)."
        )
