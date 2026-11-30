"""Einrichtung und Optionen der Haushaltsfinanzen."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback
from homeassistant.helpers import selector

from .const import (
    CONF_PIN_HASH,
    CONF_PIN_SALT,
    DEFAULT_OPTIONS,
    DOMAIN,
    NAME,
    OPT_KIOSK_LOCK_MINUTES,
    OPT_QUICK_ENTRY_WITHOUT_PIN,
    OPT_SENSORS,
    OPT_TRUSTED_USERS,
    OPT_UNLOCK_MINUTES,
)
from .pin import hash_pin, valid_pin_format

PIN_SELECTOR = selector.TextSelector(
    selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
)


def _check_pins(user_input: dict[str, Any], errors: dict[str, str], key: str = "pin") -> None:
    pin = user_input.get(key, "")
    if not valid_pin_format(pin):
        errors[key] = "pin_format"
    elif pin != user_input.get(f"{key}_repeat", ""):
        errors[f"{key}_repeat"] = "pin_mismatch"


class FinanceConfigFlow(ConfigFlow, domain=DOMAIN):
    """Config flow: set the 4-digit PIN."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        errors: dict[str, str] = {}
        if user_input is not None:
            _check_pins(user_input, errors)
            if not errors:
                pin_hash, salt = await self.hass.async_add_executor_job(
                    hash_pin, user_input["pin"]
                )
                return self.async_create_entry(
                    title=NAME,
                    data={CONF_PIN_HASH: pin_hash, CONF_PIN_SALT: salt},
                    options=dict(DEFAULT_OPTIONS),
                )
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {vol.Required("pin"): PIN_SELECTOR, vol.Required("pin_repeat"): PIN_SELECTOR}
            ),
            errors=errors,
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return FinanceOptionsFlow()


class FinanceOptionsFlow(OptionsFlow):
    """Options: users without PIN, timeouts, quick entry, sensors, new PIN."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            new_pin = user_input.pop("new_pin", "") or ""
            repeat = user_input.pop("new_pin_repeat", "") or ""
            if new_pin or repeat:
                _check_pins({"new_pin": new_pin, "new_pin_repeat": repeat}, errors, "new_pin")
            if not errors:
                if new_pin:
                    pin_hash, salt = await self.hass.async_add_executor_job(hash_pin, new_pin)
                    self.hass.config_entries.async_update_entry(
                        self.config_entry,
                        data={CONF_PIN_HASH: pin_hash, CONF_PIN_SALT: salt},
                    )
                return self.async_create_entry(data=user_input)

        users = [
            u
            for u in await self.hass.auth.async_get_users()
            if not u.system_generated and u.is_active
        ]
        options = {**DEFAULT_OPTIONS, **self.config_entry.options}
        schema = vol.Schema(
            {
                vol.Optional(OPT_TRUSTED_USERS, default=options[OPT_TRUSTED_USERS]): selector.SelectSelector(
                    selector.SelectSelectorConfig(
                        options=[selector.SelectOptionDict(value=u.id, label=u.name or u.id) for u in users],
                        multiple=True,
                        mode=selector.SelectSelectorMode.LIST,
                    )
                ),
                vol.Required(OPT_UNLOCK_MINUTES, default=options[OPT_UNLOCK_MINUTES]): selector.NumberSelector(
                    selector.NumberSelectorConfig(min=1, max=240, step=1, unit_of_measurement="min", mode=selector.NumberSelectorMode.BOX)
                ),
                vol.Required(OPT_KIOSK_LOCK_MINUTES, default=options[OPT_KIOSK_LOCK_MINUTES]): selector.NumberSelector(
                    selector.NumberSelectorConfig(min=1, max=60, step=1, unit_of_measurement="min", mode=selector.NumberSelectorMode.BOX)
                ),
                vol.Required(OPT_QUICK_ENTRY_WITHOUT_PIN, default=options[OPT_QUICK_ENTRY_WITHOUT_PIN]): selector.BooleanSelector(),
                vol.Required(OPT_SENSORS, default=options[OPT_SENSORS]): selector.BooleanSelector(),
                vol.Optional("new_pin"): PIN_SELECTOR,
                vol.Optional("new_pin_repeat"): PIN_SELECTOR,
            }
        )
        return self.async_show_form(step_id="init", data_schema=schema, errors=errors)
