"""Befehlsschicht zwischen Panel/Services und Speicher.

Ohne Home-Assistant-Abhängigkeit, damit sie auch im Entwicklungsserver und in
Tests läuft. Alle Methoden sind blockierend (Home Assistant ruft sie im
Executor auf).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Any, Callable

from . import analysis
from .pin import PinGuard, PinLockedError, valid_pin_format
from .storage import Storage, ValidationError

# Zugriffsstufen
ACCESS_NONE = "none"  # nichts ohne PIN
ACCESS_QUICK = "quick"  # nur Schnellerfassung (Option) ohne PIN
ACCESS_FULL = "full"  # entsperrt oder vertrauenswürdiger Benutzer


class AccessDenied(Exception):
    """The caller has not unlocked the finance data."""


@dataclass
class Caller:
    """Who calls a command."""

    user_id: str
    name: str | None = None
    token: str | None = None
    kiosk: bool = False


@dataclass
class Settings:
    trusted_users: list[str] = field(default_factory=list)
    unlock_minutes: float = 15
    kiosk_lock_minutes: float = 3
    quick_entry_without_pin: bool = False


@dataclass
class _Command:
    func: Callable[..., Any]
    access: str = ACCESS_FULL
    writes: bool = False


class FinanceCore:
    """Dispatches panel commands, enforces the PIN and notifies on changes."""

    def __init__(
        self,
        storage: Storage,
        guard: PinGuard,
        settings: Settings,
        version: str = "dev",
        today: Callable[[], date] = date.today,
    ) -> None:
        self.storage = storage
        self.guard = guard
        self.settings = settings
        self.version = version
        self.today = today
        self.listeners: list[Callable[[], None]] = []
        self._commands: dict[str, _Command] = {
            "status": _Command(self._status, ACCESS_NONE),
            "unlock": _Command(self._unlock, ACCESS_NONE),
            "lock": _Command(self._lock, ACCESS_NONE),
            "quick_data": _Command(self._quick_data, ACCESS_QUICK),
            "quick_add": _Command(self._quick_add, ACCESS_QUICK, writes=True),
            "data": _Command(self._data),
            "analysis": _Command(self._analysis),
            "transactions": _Command(self._transactions),
            "save_category": _Command(self._save_category, writes=True),
            "delete_category": _Command(self._delete_category, writes=True),
            "save_person": _Command(self._save_person, writes=True),
            "delete_person": _Command(self._delete_person, writes=True),
            "save_account": _Command(self._save_account, writes=True),
            "delete_account": _Command(self._delete_account, writes=True),
            "save_item": _Command(self._save_item, writes=True),
            "delete_item": _Command(self._delete_item, writes=True),
            "set_amount": _Command(self._set_amount, writes=True),
            "delete_amount": _Command(self._delete_amount, writes=True),
            "set_override": _Command(self._set_override, writes=True),
            "save_transaction": _Command(self._save_transaction, writes=True),
            "delete_transaction": _Command(self._delete_transaction, writes=True),
            "export": _Command(self._export),
            "import": _Command(self._import, writes=True),
            "seed_defaults": _Command(self._seed_defaults, writes=True),
        }

    # ------------------------------------------------------------- plumbing
    @property
    def command_names(self) -> list[str]:
        return list(self._commands)

    def trusted(self, caller: Caller) -> bool:
        return caller.user_id in self.settings.trusted_users and not caller.kiosk

    def access_level(self, caller: Caller) -> str:
        if self.trusted(caller) or self.guard.check(caller.user_id, caller.token):
            return ACCESS_FULL
        if self.settings.quick_entry_without_pin:
            return ACCESS_QUICK
        return ACCESS_NONE

    def dispatch(self, name: str, data: dict | None, caller: Caller) -> Any:
        cmd = self._commands.get(name)
        if cmd is None:
            raise ValidationError(f"Unbekannter Befehl: {name}")
        data = data or {}
        if not isinstance(data, dict):
            raise ValidationError("Daten: Objekt erwartet")
        if cmd.access != ACCESS_NONE:
            level = self.access_level(caller)
            allowed = level == ACCESS_FULL or (level == ACCESS_QUICK and cmd.access == ACCESS_QUICK)
            if not allowed:
                raise AccessDenied("Finanzen sind gesperrt, bitte PIN eingeben")
        result = cmd.func(data, caller)
        if cmd.writes:
            self.storage.log(caller.name or caller.user_id, name, _log_details(name, data))
            self.notify()
        return result

    def notify(self) -> None:
        for listener in list(self.listeners):
            listener()

    # ----------------------------------------------------------- access
    def _status(self, data: dict, caller: Caller) -> dict:
        level = self.access_level(caller)
        return {
            "version": self.version,
            "access": level,
            "trusted": self.trusted(caller),
            "unlock_minutes": self.settings.unlock_minutes,
            "kiosk_lock_minutes": self.settings.kiosk_lock_minutes,
            "quick_entry_without_pin": self.settings.quick_entry_without_pin,
            "empty": self.storage.is_empty() if level == ACCESS_FULL else None,
        }

    def _unlock(self, data: dict, caller: Caller) -> dict:
        pin = data.get("pin")
        if not valid_pin_format(pin):
            raise ValidationError("PIN: vier Ziffern")
        minutes = self.settings.kiosk_lock_minutes if caller.kiosk else self.settings.unlock_minutes
        try:
            token = self.guard.unlock(caller.user_id, pin, minutes)
        except PinLockedError as err:
            raise AccessDenied(str(err)) from err
        except ValueError as err:
            raise AccessDenied(str(err)) from err
        return {"token": token, "minutes": minutes}

    def _lock(self, data: dict, caller: Caller) -> dict:
        self.guard.lock(caller.token)
        return {"locked": True}

    # ------------------------------------------------------- quick entry
    def _quick_data(self, data: dict, caller: Caller) -> dict:
        """Names only (no amounts) for the quick entry form."""
        snap = self.storage.snapshot(with_transactions=False)
        return {
            "categories": [{"id": c["id"], "name": c["name"], "color": c["color"], "icon": c["icon"]} for c in snap["categories"]],
            "persons": [{"id": p["id"], "name": p["name"]} for p in snap["persons"]],
            "accounts": [{"id": a["id"], "name": a["name"]} for a in snap["accounts"]],
            "variable_items": [
                {"id": i["id"], "name": i["name"], "category_id": i["category_id"],
                 "person_id": i["person_id"], "account_id": i["account_id"]}
                for i in snap["items"]
                if i["kind"] == analysis.KIND_VARIABLE and i["type"] == analysis.TYPE_EXPENSE and i["active"]
            ],
        }

    def _quick_add(self, data: dict, caller: Caller) -> dict:
        payload = {k: data.get(k) for k in ("date", "amount", "category_id", "item_id", "person_id", "account_id", "note")}
        payload["type"] = analysis.TYPE_EXPENSE
        payload["date"] = payload["date"] or self.today().isoformat()
        tx_id = self.storage.save_transaction(payload, user=caller.name)
        return {"id": tx_id}

    # ---------------------------------------------------------- reading
    def _data(self, data: dict, caller: Caller) -> dict:
        return self.storage.snapshot(with_transactions=False)

    def _analysis(self, data: dict, caller: Caller) -> dict:
        today = self.today()
        year = int(data.get("year") or today.year)
        mode = data.get("mode") or analysis.MODE_DUE
        if mode not in (analysis.MODE_DUE, analysis.MODE_SPREAD):
            raise ValidationError("Modus: due oder spread")
        person = data.get("person")
        account = data.get("account")
        snap = self.storage.snapshot()
        return analysis.analyse(snap, year, mode, today, person=person, account=account)

    def _transactions(self, data: dict, caller: Caller) -> list[dict]:
        year = int(data.get("year") or self.today().year)
        month = data.get("month")
        return self.storage.transactions(year, int(month) if month else None)

    # ---------------------------------------------------------- writing
    def _save_category(self, data: dict, caller: Caller) -> dict:
        return {"id": self.storage.save_category(data)}

    def _delete_category(self, data: dict, caller: Caller) -> dict:
        self.storage.delete_category(_id(data))
        return {}

    def _save_person(self, data: dict, caller: Caller) -> dict:
        return {"id": self.storage.save_person(data)}

    def _delete_person(self, data: dict, caller: Caller) -> dict:
        self.storage.delete_person(_id(data))
        return {}

    def _save_account(self, data: dict, caller: Caller) -> dict:
        return {"id": self.storage.save_account(data)}

    def _delete_account(self, data: dict, caller: Caller) -> dict:
        self.storage.delete_account(_id(data))
        return {}

    def _save_item(self, data: dict, caller: Caller) -> dict:
        return {"id": self.storage.save_item(data)}

    def _delete_item(self, data: dict, caller: Caller) -> dict:
        self.storage.delete_item(_id(data))
        return {}

    def _set_amount(self, data: dict, caller: Caller) -> dict:
        """mode 'from' = neuer Betrag ab Monat (Historie), 'correct' = bestehenden Betrag korrigieren."""
        item_id = _id(data, "item_id")
        if data.get("mode") == "correct":
            self.storage.correct_amount(item_id, data.get("valid_from"), data.get("amount"))
        else:
            self.storage.set_amount(item_id, data.get("valid_from"), data.get("amount"))
        return {}

    def _delete_amount(self, data: dict, caller: Caller) -> dict:
        self.storage.delete_amount(_id(data, "item_id"), data.get("valid_from"))
        return {}

    def _set_override(self, data: dict, caller: Caller) -> dict:
        self.storage.set_override(
            _id(data, "item_id"), data.get("month"), data.get("amount"), data.get("note") or ""
        )
        return {}

    def _save_transaction(self, data: dict, caller: Caller) -> dict:
        return {"id": self.storage.save_transaction(data, user=caller.name)}

    def _delete_transaction(self, data: dict, caller: Caller) -> dict:
        self.storage.delete_transaction(_id(data))
        return {}

    def _export(self, data: dict, caller: Caller) -> dict:
        return self.storage.export_data()

    def _import(self, data: dict, caller: Caller) -> dict:
        return self.storage.import_data(data.get("payload"), user=caller.name)

    def _seed_defaults(self, data: dict, caller: Caller) -> dict:
        if not self.storage.is_empty():
            raise ValidationError("Es gibt bereits Daten")
        for sort, (name, color, icon) in enumerate(DEFAULT_CATEGORIES):
            self.storage.save_category({"name": name, "color": color, "icon": icon, "sort": sort})
        return {}

    # ------------------------------------------------------------ service
    def add_transaction_by_name(self, data: dict, user: str | None) -> int:
        """Service ha_finance.ausgabe_erfassen: references by name."""
        snap = self.storage.snapshot(with_transactions=False)

        def find(rows: list[dict], name: Any, label: str) -> int | None:
            if name in (None, ""):
                return None
            for row in rows:
                if row["name"].casefold() == str(name).strip().casefold():
                    return row["id"]
            raise ValidationError(f"{label} '{name}' nicht gefunden")

        payload = {
            "date": data.get("datum") or self.today().isoformat(),
            "amount": data["betrag"],
            "type": analysis.TYPE_EXPENSE,
            "category_id": find(snap["categories"], data.get("bereich"), "Bereich"),
            "item_id": find(
                [i for i in snap["items"] if i["kind"] == analysis.KIND_VARIABLE],
                data.get("posten"),
                "Variabler Posten",
            ),
            "person_id": find(snap["persons"], data.get("person"), "Person"),
            "account_id": find(snap["accounts"], data.get("konto"), "Konto"),
            "note": data.get("notiz") or "",
            "source": "service",
        }
        tx_id = self.storage.save_transaction(payload, user=user)
        self.storage.log(user, "service_add_transaction", {"id": tx_id})
        self.notify()
        return tx_id

    def summary(self) -> dict:
        return analysis.summary(self.storage.snapshot(), self.today())


# Farben: feste Reihenfolge der kategorialen Palette, ab dem 9. Bereich neutral.
PALETTE = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"]
NEUTRAL = "#9c9c9c"

DEFAULT_CATEGORIES: list[tuple[str, str, str]] = [
    ("Wohnen", PALETTE[0], "mdi:home"),
    ("Energie", PALETTE[1], "mdi:lightning-bolt"),
    ("Versicherungen", PALETTE[2], "mdi:shield-check"),
    ("Mobilität", PALETTE[3], "mdi:car"),
    ("Kommunikation & Medien", PALETTE[4], "mdi:wifi"),
    ("Lebensmittel & Haushalt", PALETTE[5], "mdi:cart"),
    ("Gesundheit", PALETTE[6], "mdi:medical-bag"),
    ("Freizeit & Urlaub", PALETTE[7], "mdi:palm-tree"),
    ("Sonstiges", NEUTRAL, "mdi:dots-horizontal"),
]


def _id(data: dict, key: str = "id") -> int:
    value = data.get(key)
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValidationError(f"{key}: ID erwartet")
    return value


def _log_details(name: str, data: dict) -> dict:
    if name == "import":
        return {"import": True}
    return {k: v for k, v in data.items() if k not in ("payload", "pin")}
