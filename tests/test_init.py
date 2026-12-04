"""Integrationstests mit echtem Home Assistant (pytest-homeassistant-custom-component)."""

from __future__ import annotations

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.ha_finance.const import (
    CONF_PIN_HASH,
    CONF_PIN_SALT,
    DEFAULT_OPTIONS,
    DOMAIN,
    OPT_SENSORS,
    OPT_TRUSTED_USERS,
    PANEL_URL_PATH,
)
from custom_components.ha_finance.pin import hash_pin


async def _setup(hass: HomeAssistant, options: dict | None = None) -> MockConfigEntry:
    pin_hash, salt = hash_pin("1234")
    entry = MockConfigEntry(
        domain=DOMAIN,
        data={CONF_PIN_HASH: pin_hash, CONF_PIN_SALT: salt},
        options={**DEFAULT_OPTIONS, **(options or {})},
        unique_id=DOMAIN,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_config_flow(hass: HomeAssistant) -> None:
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_USER})
    assert result["type"] is FlowResultType.FORM
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"pin": "12", "pin_repeat": "12"})
    assert result["errors"] == {"pin": "pin_format"}
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"pin": "1234", "pin_repeat": "4321"})
    assert result["errors"] == {"pin_repeat": "pin_mismatch"}
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"pin": "1234", "pin_repeat": "1234"})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert "1234" not in str(result["data"])
    await hass.async_block_till_done()


async def test_setup_panel_and_websocket(hass: HomeAssistant, hass_ws_client, hass_admin_user) -> None:
    entry = await _setup(hass)
    assert PANEL_URL_PATH in hass.data["frontend_panels"]
    panel = hass.data["frontend_panels"][PANEL_URL_PATH]
    assert panel.config["_panel_custom"]["module_url"].startswith("/ha_finance_static/0.4.18-")

    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": f"{DOMAIN}/status"})
    status = (await client.receive_json())["result"]
    assert status["access"] == "none"  # Admin ist nicht freigegeben -> PIN

    await client.send_json_auto_id({"type": f"{DOMAIN}/data"})
    msg = await client.receive_json()
    assert not msg["success"] and msg["error"]["code"] == "locked"

    await client.send_json_auto_id({"type": f"{DOMAIN}/unlock", "data": {"pin": "0000"}})
    msg = await client.receive_json()
    assert msg["error"]["code"] == "locked"

    await client.send_json_auto_id({"type": f"{DOMAIN}/unlock", "data": {"pin": "1234"}})
    token = (await client.receive_json())["result"]["token"]

    await client.send_json_auto_id({"type": f"{DOMAIN}/seed_defaults", "token": token})
    assert (await client.receive_json())["success"]
    await client.send_json_auto_id({"type": f"{DOMAIN}/data", "token": token})
    data = (await client.receive_json())["result"]
    assert len(data["categories"]) == 9

    await client.send_json_auto_id({"type": f"{DOMAIN}/save_item", "token": token, "data": {"name": "", "category_id": 1}})
    msg = await client.receive_json()
    assert msg["error"]["code"] == "invalid"

    await client.send_json_auto_id({"type": f"{DOMAIN}/analysis", "token": token, "data": {"year": 2026, "mode": "spread"}})
    assert (await client.receive_json())["result"]["year"] == 2026

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert PANEL_URL_PATH not in hass.data["frontend_panels"]


async def test_trusted_user_without_pin(hass: HomeAssistant, hass_ws_client, hass_admin_user) -> None:
    await _setup(hass, {OPT_TRUSTED_USERS: [hass_admin_user.id]})
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": f"{DOMAIN}/data"})
    msg = await client.receive_json()
    assert msg["success"]
    # Im Kiosk-Modus trotzdem PIN
    await client.send_json_auto_id({"type": f"{DOMAIN}/data", "kiosk": True})
    assert (await client.receive_json())["error"]["code"] == "locked"


async def test_service_and_sensors(hass: HomeAssistant, hass_ws_client, hass_admin_user) -> None:
    entry = await _setup(hass, {OPT_SENSORS: True, OPT_TRUSTED_USERS: [hass_admin_user.id]})
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": f"{DOMAIN}/seed_defaults"})
    assert (await client.receive_json())["success"]

    await hass.services.async_call(
        DOMAIN, "ausgabe_erfassen", {"betrag": 42.5, "bereich": "Mobilität", "notiz": "Tanken"}, blocking=True
    )
    # Text-Betrag wie von Assist, Bereich über das Posten-Feld, mit Antwort
    response = await hass.services.async_call(
        DOMAIN, "ausgabe_erfassen", {"betrag": "7,50 €", "posten": "mobilität"},
        blocking=True, return_response=True,
    )
    assert response["betrag"] == 7.5 and response["bereich"] == "Mobilität"
    await hass.async_block_till_done()

    registry = er.async_get(hass)
    ids = {
        key: registry.async_get_entity_id("sensor", DOMAIN, f"{entry.entry_id}_{key}")
        for key in ("ausgaben_monat", "ausgaben_jahr_erwartet", "ausgaben_jahr_bisher", "fixkosten_monat")
    }
    assert all(ids.values())
    month = hass.states.get(ids["ausgaben_monat"])
    assert float(month.state) == 50.0
    assert float(hass.states.get(ids["ausgaben_jahr_bisher"]).state) == 50.0
    assert month.attributes["unit_of_measurement"] == "EUR"


async def test_options_flow_changes_pin(hass: HomeAssistant) -> None:
    entry = await _setup(hass)
    old_hash = entry.data[CONF_PIN_HASH]
    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert result["type"] is FlowResultType.FORM
    result = await hass.config_entries.options.async_configure(
        result["flow_id"],
        {**DEFAULT_OPTIONS, "new_pin": "5678", "new_pin_repeat": "5678"},
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.data[CONF_PIN_HASH] != old_hash
    assert "new_pin" not in entry.options
