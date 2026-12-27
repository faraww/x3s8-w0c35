"""Kontoauszüge aus Paperless-ngx: Zugriff, Schlagwörter, Verknüpfung mit Buchungen."""

from __future__ import annotations

import base64

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.ha_finance.const import DOMAIN, OPT_TRUSTED_USERS

from .test_init import _setup

URL = "http://paperless.test:8000"
PDF = b"%PDF-1.4 test"


def _paperless(hass: HomeAssistant) -> None:
    MockConfigEntry(domain="paperless_ngx", data={"url": URL + "/", "api_key": "geheim", "verify_ssl": True}).add_to_hass(hass)


def _tags(mock, done: bool = True) -> None:
    mock.get(f"{URL}/api/tags/", params={"name__iexact": "Finanzen: Import"},
             json={"results": [{"id": 18, "name": "Finanzen: Import"}]})
    mock.get(f"{URL}/api/tags/", params={"name__iexact": "In Finanzen"},
             json={"results": [{"id": 19, "name": "In Finanzen"}] if done else []})


async def _call(client, cmd: str, data: dict | None = None, **extra) -> dict:
    await client.send_json_auto_id({"type": f"{DOMAIN}/{cmd}", "data": data or {}, **extra})
    return await client.receive_json()


@pytest.fixture
async def client(hass, hass_ws_client, hass_admin_user):
    await _setup(hass, {OPT_TRUSTED_USERS: [hass_admin_user.id]})
    return await hass_ws_client(hass)


async def test_locked_without_pin(hass, client, aioclient_mock) -> None:
    _paperless(hass)
    for cmd in ("paperless_info", "paperless_documents", "paperless_file", "paperless_done"):
        msg = await _call(client, cmd, {"id": 2}, kiosk=True)
        assert msg["error"]["code"] == "locked"
    assert aioclient_mock.call_count == 0


async def test_not_configured(client) -> None:
    assert (await _call(client, "paperless_info"))["result"]["available"] is False
    assert (await _call(client, "paperless_documents"))["error"]["code"] == "invalid"


async def test_list_file_done(hass, client, aioclient_mock) -> None:
    _paperless(hass)
    _tags(aioclient_mock)
    aioclient_mock.get(f"{URL}/api/documents/", json={"results": [{"id": 2, "title": "Auszug", "created": "2026-12-01"}]})
    aioclient_mock.get(f"{URL}/api/documents/2/", json={"id": 2, "title": "Auszug", "tags": [3, 18, 13]})
    aioclient_mock.get(f"{URL}/api/documents/2/download/", content=PDF)
    aioclient_mock.patch(f"{URL}/api/documents/2/", json={})

    info = (await _call(client, "paperless_info"))["result"]
    assert info["available"] and info["url"] == URL and "geheim" not in str(info)
    assert (await _call(client, "paperless_documents"))["result"] == [{"id": 2, "title": "Auszug", "created": "2026-12-01"}]
    file = (await _call(client, "paperless_file", {"id": 2}))["result"]
    assert base64.b64decode(file["content"]) == PDF
    assert (await _call(client, "paperless_done", {"id": 2}))["success"]
    method, _url, body, headers = aioclient_mock.mock_calls[-1]
    assert method.upper() == "PATCH" and body == {"tags": [3, 13, 19]}
    assert headers["Authorization"] == "Token geheim"


async def test_only_marked_documents(hass, client, aioclient_mock) -> None:
    _paperless(hass)
    _tags(aioclient_mock)
    aioclient_mock.get(f"{URL}/api/documents/5/", json={"id": 5, "title": "Privat", "tags": [3]})
    for cmd in ("paperless_file", "paperless_done"):
        msg = await _call(client, cmd, {"id": 5})
        assert msg["error"]["code"] == "invalid" and "Schlagwort" in msg["error"]["message"]
    assert not any("download" in str(c[1]) or c[0].upper() == "PATCH" for c in aioclient_mock.mock_calls)
    for bad in ("../tags/1", 0, True, None):
        assert (await _call(client, "paperless_file", {"id": bad}))["error"]["code"] == "invalid"


async def test_errors(hass, client, aioclient_mock) -> None:
    _paperless(hass)
    _tags(aioclient_mock, done=False)
    assert "In Finanzen" in (await _call(client, "paperless_documents"))["error"]["message"]
    aioclient_mock.clear_requests()
    aioclient_mock.get(f"{URL}/api/tags/", status=401)
    assert "abgelehnt" in (await _call(client, "paperless_documents"))["error"]["message"]
    aioclient_mock.clear_requests()
    aioclient_mock.get(f"{URL}/api/tags/", exc=TimeoutError())
    assert "nicht erreichbar" in (await _call(client, "paperless_documents"))["error"]["message"]


async def test_import_links_document(client) -> None:
    await _call(client, "seed_defaults")
    cat = (await _call(client, "data"))["result"]["categories"][0]["id"]
    acc = (await _call(client, "save_account", {"name": "Karte"}))["result"]["id"]
    old = (await _call(client, "save_transaction", {"date": "2026-11-02", "amount": 500, "type": "expense", "category_id": cat}))["result"]["id"]
    base = {"type": "expense", "account_id": acc, "origin": "ocr", "category_id": cat}
    rows = [
        base | {"date": "2026-11-02", "amount": 500, "counterparty": "A", "action": "link", "link_id": old},
        base | {"date": "2026-11-03", "amount": 700, "counterparty": "B"},
        base | {"date": "2026-11-04", "amount": 900, "counterparty": "C", "action": "skip"},
    ]
    data = {"rows": rows, "account_id": acc, "document_id": 2, "document_title": "Auszug"}
    assert (await _call(client, "import_transactions", data))["success"]  # nur Prüfung: keine Verknüpfung
    assert (await _call(client, "transaction", {"id": old}))["result"]["documents"] == []
    res = (await _call(client, "import_transactions", data | {"dry_run": False}))["result"]
    new = res["rows"][1]["id"]
    for tx in (old, new):
        assert (await _call(client, "transaction", {"id": tx}))["result"]["documents"] == [{"id": 2, "title": "Auszug"}]
    # zweites Dokument mit denselben Zeilen: nur verknüpfen, nichts doppelt
    res = (await _call(client, "import_transactions", data | {"dry_run": False, "document_id": 9, "document_title": "Kopie"}))["result"]
    assert res["counts"]["imported"] == 0
    assert [d["id"] for d in (await _call(client, "transaction", {"id": new}))["result"]["documents"]] == [2, 9]
    # Export und Import behalten die Verknüpfung
    payload = (await _call(client, "export"))["result"]
    assert len(payload["document_links"]) == 4
    assert (await _call(client, "import", {"payload": payload}))["success"]
    assert len((await _call(client, "export"))["result"]["document_links"]) == 4
    assert (await _call(client, "import_transactions", data | {"document_id": "2"}))["error"]["code"] == "invalid"
