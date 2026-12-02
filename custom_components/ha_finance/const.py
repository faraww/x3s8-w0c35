"""Konstanten der Integration Haushaltsfinanzen."""

from __future__ import annotations

DOMAIN = "ha_finance"
NAME = "Haushaltsfinanzen"

DB_DIR = "ha_finance"
DB_FILE = "finance.db"

PANEL_URL_PATH = "finanzen"
PANEL_TITLE = "Finanzen"
PANEL_ICON = "mdi:finance"
PANEL_ELEMENT = "ha-finance-panel"
STATIC_URL_BASE = "/ha_finance_static"

SIGNAL_UPDATED = f"{DOMAIN}_updated"

# Config-Entry-Daten
CONF_PIN_HASH = "pin_hash"
CONF_PIN_SALT = "pin_salt"

# Optionen
OPT_TRUSTED_USERS = "trusted_users"
OPT_UNLOCK_MINUTES = "unlock_minutes"
OPT_KIOSK_LOCK_MINUTES = "kiosk_lock_minutes"
OPT_QUICK_ENTRY_WITHOUT_PIN = "quick_entry_without_pin"
OPT_SENSORS = "sensors"

DEFAULT_OPTIONS: dict = {
    OPT_TRUSTED_USERS: [],
    OPT_UNLOCK_MINUTES: 15,
    OPT_KIOSK_LOCK_MINUTES: 3,
    OPT_QUICK_ENTRY_WITHOUT_PIN: False,
    OPT_SENSORS: False,
}

SERVICE_ADD_TRANSACTION = "ausgabe_erfassen"
