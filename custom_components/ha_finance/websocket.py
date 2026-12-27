"""Websocket-Befehle ha_finance/<befehl> für Panel und Kiosk-Einbindung."""

from __future__ import annotations

import logging
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback

from . import paperless
from .const import DOMAIN
from .core import ACCESS_FULL, AccessDenied, Caller
from .storage import ValidationError

_LOGGER = logging.getLogger(__name__)

COMMANDS = [
    "status", "unlock", "lock", "quick_data", "quick_add", "quick_undo", "data", "analysis",
    "forecast",
    "transactions", "item_transactions", "save_category", "delete_category", "save_person", "delete_person",
    "save_account", "delete_account", "save_item", "delete_item", "set_amount",
    "delete_amount", "set_override", "save_transaction", "delete_transaction",
    "export", "import", "seed_defaults",
    "set_tax", "tax_review", "tax_export", "import_transactions", "rules", "save_rule", "delete_rule", "import_runs", "import_lines", "transaction", "search", "patch_item", "bulk_assign", "batch",
    "balances", "save_balance", "delete_balance", "balance_moves",
    "recurring", "recurring_adopt", "dismiss", "amazon_match", "amazon_apply",
]

_REGISTERED_KEY = f"{DOMAIN}_ws_registered"


def _make_handler(name: str):
    @websocket_api.websocket_command(
        {
            vol.Required("type"): f"{DOMAIN}/{name}",
            vol.Optional("token"): vol.Any(str, None),
            vol.Optional("kiosk", default=False): bool,
            vol.Optional("data", default={}): dict,
        }
    )
    @websocket_api.async_response
    async def handler(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        from . import get_core  # noqa: PLC0415  (vermeidet Import-Zyklus)

        core = get_core(hass)
        if core is None:
            connection.send_error(msg["id"], "not_loaded", "Haushaltsfinanzen sind nicht geladen")
            return
        user = connection.user
        caller = Caller(
            user_id=user.id,
            name=user.name,
            token=msg.get("token"),
            kiosk=msg.get("kiosk", False),
        )
        try:
            result = await hass.async_add_executor_job(core.dispatch, name, msg["data"], caller)
        except AccessDenied as err:
            connection.send_error(msg["id"], "locked", str(err))
            return
        except ValidationError as err:
            connection.send_error(msg["id"], "invalid", str(err))
            return
        except Exception:  # noqa: BLE001
            _LOGGER.exception("Fehler bei %s/%s", DOMAIN, name)
            connection.send_error(msg["id"], "unknown_error", "Interner Fehler, siehe Log")
            return
        connection.send_result(msg["id"], result)

    return handler


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/users",
        vol.Optional("token"): vol.Any(str, None),
        vol.Optional("kiosk", default=False): bool,
        vol.Optional("data", default={}): dict,
    }
)
@websocket_api.async_response
async def _handle_users(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """HA-Benutzer für die Zuordnung Person <-> Benutzer (nur entsperrt)."""
    from . import get_core  # noqa: PLC0415

    core = get_core(hass)
    if core is None:
        connection.send_error(msg["id"], "not_loaded", "Haushaltsfinanzen sind nicht geladen")
        return
    caller = Caller(
        user_id=connection.user.id, name=connection.user.name,
        token=msg.get("token"), kiosk=msg.get("kiosk", False),
    )
    if await hass.async_add_executor_job(core.access_level, caller) != ACCESS_FULL:
        connection.send_error(msg["id"], "locked", "Finanzen sind gesperrt, bitte PIN eingeben")
        return
    users = [
        {"id": u.id, "name": u.name or u.id}
        for u in await hass.auth.async_get_users()
        if not u.system_generated and u.is_active
    ]
    connection.send_result(msg["id"], sorted(users, key=lambda u: u["name"].casefold()))


def _make_paperless_handler(name: str, func):
    """Paperless-Befehle: nur entsperrt, laufen in der Ereignisschleife (Netzwerk)."""

    @websocket_api.websocket_command(
        {
            vol.Required("type"): f"{DOMAIN}/{name}",
            vol.Optional("token"): vol.Any(str, None),
            vol.Optional("kiosk", default=False): bool,
            vol.Optional("data", default={}): dict,
        }
    )
    @websocket_api.async_response
    async def handler(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        from . import get_core  # noqa: PLC0415

        core = get_core(hass)
        if core is None:
            connection.send_error(msg["id"], "not_loaded", "Haushaltsfinanzen sind nicht geladen")
            return
        caller = Caller(
            user_id=connection.user.id, name=connection.user.name,
            token=msg.get("token"), kiosk=msg.get("kiosk", False),
        )
        if await hass.async_add_executor_job(core.access_level, caller) != ACCESS_FULL:
            connection.send_error(msg["id"], "locked", "Finanzen sind gesperrt, bitte PIN eingeben")
            return
        try:
            result = await func(hass, msg["data"])
        except ValidationError as err:
            connection.send_error(msg["id"], "invalid", str(err))
            return
        except Exception:  # noqa: BLE001
            _LOGGER.exception("Fehler bei %s/%s", DOMAIN, name)
            connection.send_error(msg["id"], "unknown_error", "Interner Fehler, siehe Log")
            return
        connection.send_result(msg["id"], result)

    return handler


@callback
def async_register_websocket(hass: HomeAssistant) -> None:
    if hass.data.get(_REGISTERED_KEY):
        return
    for name in COMMANDS:
        websocket_api.async_register_command(hass, _make_handler(name))
    websocket_api.async_register_command(hass, _handle_users)
    for name, func in paperless.COMMANDS.items():
        websocket_api.async_register_command(hass, _make_paperless_handler(name, func))
    hass.data[_REGISTERED_KEY] = True
