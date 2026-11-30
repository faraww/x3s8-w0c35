"""Service ha_finance.ausgabe_erfassen für Automationen, Skripte und Assist."""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal

import voluptuous as vol

from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv

from .const import DOMAIN, SERVICE_ADD_TRANSACTION
from .storage import ValidationError

SCHEMA_ADD = vol.Schema(
    {
        vol.Required("betrag"): vol.All(vol.Coerce(float), vol.Range(min=0.01, max=1_000_000)),
        vol.Required("bereich"): cv.string,
        vol.Optional("posten"): cv.string,
        vol.Optional("person"): cv.string,
        vol.Optional("konto"): cv.string,
        vol.Optional("datum"): cv.date,
        vol.Optional("notiz"): cv.string,
    }
)


def to_cents(value: float) -> int:
    return int((Decimal(str(value)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


@callback
def async_register_services(hass: HomeAssistant) -> None:
    if hass.services.has_service(DOMAIN, SERVICE_ADD_TRANSACTION):
        return

    async def _add(call: ServiceCall) -> None:
        from . import get_core  # noqa: PLC0415

        core = get_core(hass)
        if core is None:
            raise HomeAssistantError("Haushaltsfinanzen sind nicht geladen")
        user_name = None
        if call.context.user_id:
            user = await hass.auth.async_get_user(call.context.user_id)
            user_name = user.name if user else None
        data = dict(call.data)
        data["betrag"] = to_cents(data["betrag"])
        if "datum" in data:
            data["datum"] = data["datum"].isoformat()
        try:
            await hass.async_add_executor_job(core.add_transaction_by_name, data, user_name or "Service")
        except ValidationError as err:
            raise ServiceValidationError(str(err)) from err

    hass.services.async_register(DOMAIN, SERVICE_ADD_TRANSACTION, _add, schema=SCHEMA_ADD)


@callback
def async_unregister_services(hass: HomeAssistant) -> None:
    hass.services.async_remove(DOMAIN, SERVICE_ADD_TRANSACTION)
