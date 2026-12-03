"""PUT /api/ledgers/{id} keeps the opening balance when the client does not send it."""


def _body(**extra):
    body = {"name": "Opening Co", "address": "Mumbai", "gst": "27ABCDE1234F1Z0", "phone_number": "9999999999"}
    body.update(extra)
    return body


def _create(client, opening_balance=1000.10):
    response = client.post("/api/ledgers/", json=_body(opening_balance=opening_balance))
    assert response.status_code == 200, response.text
    assert response.json()["opening_balance"] == opening_balance
    return response.json()["id"]


def _stored_opening_balance(client, ledger_id):
    response = client.get(f"/api/ledgers/{ledger_id}")
    assert response.status_code == 200, response.text
    return response.json()["opening_balance"]


def test_update_without_opening_balance_keeps_it(client):
    ledger_id = _create(client)

    updated = client.put(f"/api/ledgers/{ledger_id}", json=_body(phone_number="8888888888"))

    assert updated.status_code == 200, updated.text
    assert updated.json()["phone_number"] == "8888888888"
    assert updated.json()["opening_balance"] == 1000.10
    assert _stored_opening_balance(client, ledger_id) == 1000.10


def test_update_with_a_new_opening_balance_changes_it(client):
    ledger_id = _create(client)

    updated = client.put(f"/api/ledgers/{ledger_id}", json=_body(opening_balance=250))

    assert updated.status_code == 200, updated.text
    assert _stored_opening_balance(client, ledger_id) == 250


def test_update_with_an_explicit_zero_or_null_removes_it(client):
    for cleared in (0, None):
        ledger_id = _create(client)
        updated = client.put(f"/api/ledgers/{ledger_id}", json=_body(opening_balance=cleared))
        assert updated.status_code == 200, updated.text
        assert not _stored_opening_balance(client, ledger_id)
        client.delete(f"/api/ledgers/{ledger_id}")
