"""Haushaltsfinanzen: monatliche Kosten erfassen und über das Jahr auswerten."""

from __future__ import annotations

import logging
from dataclasses import dataclass

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.typing import ConfigType

from .const import (
    CONF_PIN_HASH,
    CONF_PIN_SALT,
    DB_DIR,
    DB_FILE,
    DEFAULT_OPTIONS,
    DOMAIN,
    OPT_KIOSK_LOCK_MINUTES,
    OPT_QUICK_ENTRY_WITHOUT_PIN,
    OPT_SENSORS,
    OPT_TRUSTED_USERS,
    OPT_UNLOCK_MINUTES,
    SIGNAL_UPDATED,
)
from .core import FinanceCore, Settings
from .frontend import async_register_frontend, async_unregister_frontend, frontend_version
from .pin import PinGuard
from .services import async_register_services, async_unregister_services
from .storage import Storage
from .websocket import async_register_websocket

_LOGGER = logging.getLogger(__name__)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
PLATFORMS: list[Platform] = [Platform.SENSOR]


@dataclass
class FinanceRuntime:
    """Runtime objects of the config entry."""

    core: FinanceCore
    storage: Storage


type FinanceConfigEntry = ConfigEntry[FinanceRuntime]


def settings_from_options(options: dict) -> Settings:
    merged = {**DEFAULT_OPTIONS, **options}
    return Settings(
        trusted_users=list(merged[OPT_TRUSTED_USERS]),
        unlock_minutes=float(merged[OPT_UNLOCK_MINUTES]),
        kiosk_lock_minutes=float(merged[OPT_KIOSK_LOCK_MINUTES]),
        quick_entry_without_pin=bool(merged[OPT_QUICK_ENTRY_WITHOUT_PIN]),
    )


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register websocket commands once."""
    async_register_websocket(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: FinanceConfigEntry) -> bool:
    """Set up Haushaltsfinanzen from a config entry."""
    storage = Storage(hass.config.path(DB_DIR, DB_FILE))
    await hass.async_add_executor_job(storage.open)

    version = await frontend_version(hass)
    guard = PinGuard(entry.data[CONF_PIN_HASH], entry.data[CONF_PIN_SALT])
    core = FinanceCore(storage, guard, settings_from_options(entry.options), version=version)

    @callback
    def _changed() -> None:
        async_dispatcher_send(hass, SIGNAL_UPDATED)

    # Listener laufen im Executor-Thread; Signal thread-sicher in den Loop geben.
    core.listeners.append(lambda: hass.loop.call_soon_threadsafe(_changed))

    entry.runtime_data = FinanceRuntime(core=core, storage=storage)

    await async_register_frontend(hass, version)
    async_register_services(hass)

    if entry.options.get(OPT_SENSORS, DEFAULT_OPTIONS[OPT_SENSORS]):
        await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    entry.async_on_unload(entry.add_update_listener(_async_update_listener))
    return True


async def _async_update_listener(hass: HomeAssistant, entry: FinanceConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: FinanceConfigEntry) -> bool:
    """Unload a config entry."""
    unload_ok = True
    if entry.options.get(OPT_SENSORS, DEFAULT_OPTIONS[OPT_SENSORS]):
        unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if not unload_ok:
        return False
    async_unregister_frontend(hass)
    async_unregister_services(hass)
    await hass.async_add_executor_job(entry.runtime_data.storage.close)
    return True


def get_core(hass: HomeAssistant) -> FinanceCore | None:
    """Return the core of the (single) loaded entry."""
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        return entry.runtime_data.core
    return None
