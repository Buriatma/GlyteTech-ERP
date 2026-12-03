"""Issue #1304: a quantity with more than 3 decimal places is refused, not rounded."""

import json
from decimal import Decimal

import pytest
from pydantic import ValidationError

from src.core.quantity import check_quantity_places
from src.schemas.bom import BOMCreate, BOMUpdate, ProduceRequest
from src.schemas.inventory import InventoryAdjust
from src.schemas.invoice import InvoiceItemCreate

MESSAGE = "Quantity can have at most 3 decimal places"


@pytest.mark.parametrize("raw", ["1.5", "2", "1.250", "1.005", "0.001", "0.1", "999999999.999", "1e-3"])
def test_valid_quantities_pass_from_json_text(raw):
    item = InvoiceItemCreate.model_validate_json('{"product_id": 1, "quantity": %s}' % raw)
    assert Decimal(str(item.quantity)) == Decimal(raw)


@pytest.mark.parametrize("raw", ["1.2345", "0.0004", "1.0005", "0.1234", "1e-4"])
def test_too_precise_quantities_fail_from_json_text(raw):
    with pytest.raises(ValidationError, match=MESSAGE):
        InvoiceItemCreate.model_validate_json('{"product_id": 1, "quantity": %s}' % raw)


def test_float_sum_artifacts_are_refused_as_sent():
    # 0.1 + 0.2 is 0.30000000000000004 as a float: that is what the client sent.
    with pytest.raises(ValueError, match=MESSAGE):
        check_quantity_places(0.1 + 0.2)


@pytest.mark.parametrize("model, extra", [
    (InventoryAdjust, {"product_id": 1}),
    (ProduceRequest, {"product_id": 1}),
    (BOMCreate, {"product_id": 1, "component_product_id": 2}),
])
def test_every_quantity_input_shares_the_rule(model, extra):
    field = "quantity_required" if model is BOMCreate else "quantity"
    model.model_validate({**extra, field: 1.235})
    with pytest.raises(ValidationError, match=MESSAGE):
        model.model_validate({**extra, field: 1.2345})
    with pytest.raises(ValidationError, match=MESSAGE):
        model.model_validate({**extra, field: 0.0004})


def test_bom_update_shares_the_rule():
    with pytest.raises(ValidationError, match=MESSAGE):
        BOMUpdate.model_validate({"quantity_required": 0.0004})


def _setup(client, sku, stock):
    ledger = client.post(
        "/api/ledgers/",
        json={"name": "Qty Buyer " + sku, "address": "1 Main St", "phone_number": "9876543210"},
    ).json()
    product = client.post(
        "/api/products/",
        json={"sku": sku, "name": "Cable " + sku, "price": 100000, "allow_decimal": True,
              "gst_rate": 0, "initial_quantity": stock},
    ).json()
    return ledger["id"], product["id"]


def _stock(client, sku):
    return client.get("/api/inventory/", params={"search": sku}).json()["items"][0]["quantity"]


def _sale(client, ledger_id, product_id, quantity):
    body = json.dumps({
        "ledger_id": ledger_id, "voucher_type": "sales", "tax_inclusive": False,
        "apply_round_off": False,
        "items": [{"product_id": product_id, "quantity": "__Q__", "unit_price": 100000}],
    }).replace('"__Q__"', str(quantity))
    return client.post("/api/invoices/", content=body, headers={"Content-Type": "application/json"})


@pytest.mark.parametrize("quantity", ["1.2345", "0.0004"])
def test_sale_with_too_many_decimals_is_refused_and_stock_unchanged(client, quantity):
    ledger_id, product_id = _setup(client, "QDP1", 6.5)
    response = _sale(client, ledger_id, product_id, quantity)
    assert response.status_code == 422, response.text
    assert MESSAGE in response.text
    assert client.get("/api/invoices/").json()["total"] == 0
    assert _stock(client, "QDP1") == 6.5


def test_sale_with_three_decimals_is_billed_and_stored_alike(client):
    ledger_id, product_id = _setup(client, "QDP2", 6.5)
    response = _sale(client, ledger_id, product_id, "1.235")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["items"][0]["quantity"] == 1.235
    assert body["total_amount"] == 123500
    assert _stock(client, "QDP2") == 5.265


@pytest.mark.parametrize("quantity", [0.0004, 1.2345])
def test_adjust_with_too_many_decimals_is_refused(client, quantity):
    _, product_id = _setup(client, "QDP3", 6.5)
    response = client.post("/api/inventory/adjust", json={"product_id": product_id, "quantity": quantity})
    assert response.status_code == 422, response.text
    assert MESSAGE in response.text
    assert _stock(client, "QDP3") == 6.5


def test_adjust_with_three_decimals_is_applied(client):
    _, product_id = _setup(client, "QDP4", 6.5)
    response = client.post("/api/inventory/adjust", json={"product_id": product_id, "quantity": 1.235})
    assert response.status_code == 200, response.text
    assert _stock(client, "QDP4") == 7.735


def test_produce_with_too_many_decimals_is_refused(client):
    _, product_id = _setup(client, "QDP5", 0)
    response = client.post("/api/inventory/produce", json={"product_id": product_id, "quantity": 0.0004})
    assert response.status_code == 422, response.text
    assert MESSAGE in response.text
    assert _stock(client, "QDP5") == 0
