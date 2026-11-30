"""Optionale Sensoren mit Beträgen (in den Optionen einschaltbar).

Achtung: Sensorwerte sind für alle Home-Assistant-Benutzer lesbar, auch auf
geteilten Geräten. Deshalb sind sie standardmäßig aus.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorEntityDescription
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.event import async_track_time_change

from . import FinanceConfigEntry
from .const import DOMAIN, NAME, SIGNAL_UPDATED


@dataclass(frozen=True, kw_only=True)
class FinanceSensorDescription(SensorEntityDescription):
    value: Callable[[dict], float]
    attributes: Callable[[dict], dict[str, Any]] | None = None


def _eur(cents: float) -> float:
    return round(cents / 100, 2)


SENSORS: tuple[FinanceSensorDescription, ...] = (
    FinanceSensorDescription(
        key="ausgaben_monat",
        translation_key="ausgaben_monat",
        value=lambda s: _eur(s["month_due"]),
        attributes=lambda s: {"umgelegt": _eur(s["month_spread"])},
    ),
    FinanceSensorDescription(
        key="ausgaben_jahr_erwartet",
        translation_key="ausgaben_jahr_erwartet",
        value=lambda s: _eur(s["year_expected"]),
        attributes=lambda s: {"bereiche": {k: _eur(v) for k, v in s["categories_year"].items()}},
    ),
    FinanceSensorDescription(
        key="ausgaben_jahr_bisher",
        translation_key="ausgaben_jahr_bisher",
        value=lambda s: _eur(s["year_so_far"]),
    ),
    FinanceSensorDescription(
        key="fixkosten_monat",
        translation_key="fixkosten_monat",
        value=lambda s: _eur(s["fixed_month"]),
    ),
    FinanceSensorDescription(
        key="prognose_naechster_monat",
        translation_key="prognose_naechster_monat",
        value=lambda s: _eur(s["next_month"]),
        attributes=lambda s: {"monat": s["next_month_key"], "davon_variabel": _eur(s["next_month_variable"])},
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: FinanceConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    core = entry.runtime_data.core
    entities = [FinanceSensor(entry, desc) for desc in SENSORS]
    async_add_entities(entities)

    async def _refresh(*_: Any) -> None:
        summary = await hass.async_add_executor_job(core.summary)
        for entity in entities:
            entity.update_from(summary)

    @callback
    def _schedule(*_: Any) -> None:
        hass.async_create_task(_refresh())

    entry.async_on_unload(async_dispatcher_connect(hass, SIGNAL_UPDATED, _schedule))
    # Monatswechsel und Tageswechsel
    entry.async_on_unload(async_track_time_change(hass, _schedule, hour=0, minute=0, second=10))
    await _refresh()


class FinanceSensor(SensorEntity):
    _attr_has_entity_name = True
    _attr_device_class = SensorDeviceClass.MONETARY
    _attr_native_unit_of_measurement = "EUR"
    _attr_suggested_display_precision = 2
    _attr_should_poll = False

    entity_description: FinanceSensorDescription

    def __init__(self, entry: FinanceConfigEntry, description: FinanceSensorDescription) -> None:
        self.entity_description = description
        self._attr_unique_id = f"{entry.entry_id}_{description.key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=NAME,
            entry_type=DeviceEntryType.SERVICE,
        )

    @callback
    def update_from(self, summary: dict) -> None:
        self._attr_native_value = self.entity_description.value(summary)
        if self.entity_description.attributes:
            self._attr_extra_state_attributes = self.entity_description.attributes(summary)
        if self.hass is not None:
            self.async_write_ha_state()

