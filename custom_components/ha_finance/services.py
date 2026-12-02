"""Service ha_finance.ausgabe_erfassen für Automationen, Skripte und Assist."""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

import voluptuous as vol

from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv

from .const import DOMAIN, SERVICE_ADD_TRANSACTION
from .storage import ValidationError


def parse_amount(value: Any) -> Decimal:
    """Betrag als Zahl oder Text: 42.5, "42,50", "42,50 €", "1.234,56"."""
    if isinstance(value, bool):
        raise vol.Invalid("Betrag ungültig")
    if isinstance(value, (int, float)):
        amount = Decimal(str(value))
    else:
        text = str(value).replace("€", "").replace("Euro", "").replace("euro", "").strip()
        text = text.replace(" ", "")
        if "," in text:
            text = text.replace(".", "").replace(",", ".")
        try:
            amount = Decimal(text)
        except InvalidOperation as err:
            raise vol.Invalid(f"Betrag „{value}“ nicht verstanden") from err
    if not Decimal("0.01") <= amount <= Decimal("1000000"):
        raise vol.Invalid("Betrag außerhalb des erlaubten Bereichs")
    return amount


SCHEMA_ADD = vol.All(
    vol.Schema(
        {
            vol.Required("betrag"): parse_amount,
            vol.Optional("bereich"): cv.string,
            vol.Optional("posten"): cv.string,
            vol.Optional("person"): cv.string,
            vol.Optional("konto"): cv.string,
            vol.Optional("datum"): cv.date,
            vol.Optional("notiz"): cv.string,
        }
    ),
    cv.has_at_least_one_key("posten", "bereich"),
)


def to_cents(value: Decimal | float) -> int:
    return int((Decimal(str(value)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


@callback
def async_register_services(hass: HomeAssistant) -> None:
    if hass.services.has_service(DOMAIN, SERVICE_ADD_TRANSACTION):
        return

    async def _add(call: ServiceCall) -> ServiceResponse:
        from . import get_core  # noqa: PLC0415

        core = get_core(hass)
        if core is None:
            raise HomeAssistantError("Haushaltsfinanzen sind nicht geladen")
        user_name = None
        user_id = call.context.user_id
        if user_id:
            user = await hass.auth.async_get_user(user_id)
            user_name = user.name if user else None
        data = dict(call.data)
        data["betrag"] = to_cents(data["betrag"])
        if "datum" in data:
            data["datum"] = data["datum"].isoformat()
        try:
            result = await hass.async_add_executor_job(
                core.add_transaction_by_name, data, user_name or "Service", user_id
            )
        except ValidationError as err:
            raise ServiceValidationError(str(err)) from err
        return result if call.return_response else None

    hass.services.async_register(
        DOMAIN,
        SERVICE_ADD_TRANSACTION,
        _add,
        schema=SCHEMA_ADD,
        supports_response=SupportsResponse.OPTIONAL,
    )


@callback
def async_unregister_services(hass: HomeAssistant) -> None:
    hass.services.async_remove(DOMAIN, SERVICE_ADD_TRANSACTION)
