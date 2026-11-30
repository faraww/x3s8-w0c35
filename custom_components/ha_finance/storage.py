"""SQLite-Speicher der Haushaltsfinanzen.

Alle Methoden sind blockierend und laufen in Home Assistant im Executor.
Beträge werden als ganze Cent gespeichert, Monate als 'YYYY-MM'.
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .analysis import KIND_FIXED, KIND_VARIABLE, TYPE_EXPENSE, TYPE_INCOME, TYPE_TRANSFER

SCHEMA_VERSION = 2
EXPORT_FORMAT = "ha_finance"
EXPORT_VERSION = 1

_MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
_DATE_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$")
_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

SCHEMA = """
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT,
    icon TEXT,
    sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS persons (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT,
    sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'shared',
    person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
    sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'expense',
    kind TEXT NOT NULL DEFAULT 'fixed',
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
    account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    target_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    interval INTEGER NOT NULL DEFAULT 1,
    start_month INTEGER,
    months TEXT,
    begin TEXT,
    end TEXT,
    note TEXT NOT NULL DEFAULT '',
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS item_amounts (
    id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    valid_from TEXT NOT NULL,
    amount INTEGER NOT NULL,
    UNIQUE(item_id, valid_from)
);
CREATE TABLE IF NOT EXISTS item_overrides (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    month TEXT NOT NULL,
    amount INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(item_id, month)
);
CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    amount INTEGER NOT NULL,
    type TEXT NOT NULL DEFAULT 'expense',
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
    person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
    account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',
    created_by TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
CREATE TABLE IF NOT EXISTS log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    user TEXT,
    action TEXT NOT NULL,
    details TEXT
);
"""

ITEM_TYPES = {TYPE_EXPENSE, TYPE_INCOME, TYPE_TRANSFER}
ITEM_KINDS = {KIND_FIXED, KIND_VARIABLE}
INTERVALS = {0, 1, 2, 3, 6, 12}
ACCOUNT_KINDS = {"shared", "private"}


class ValidationError(ValueError):
    """Invalid input from the panel or a service call."""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _str(value: Any, field: str, *, required: bool = True, max_len: int = 200) -> str:
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ValidationError(f"{field}: Text erwartet")
    value = value.strip()
    if required and not value:
        raise ValidationError(f"{field}: darf nicht leer sein")
    if len(value) > max_len:
        raise ValidationError(f"{field}: höchstens {max_len} Zeichen")
    return value


def _int(value: Any, field: str, *, allow_none: bool = False) -> int | None:
    if value is None or value == "":
        if allow_none:
            return None
        raise ValidationError(f"{field}: Zahl erwartet")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValidationError(f"{field}: Zahl erwartet")
    if isinstance(value, float) and not value.is_integer():
        raise ValidationError(f"{field}: ganze Zahl erwartet")
    return int(value)


def _cents(value: Any, field: str = "Betrag") -> int:
    """Amount in cents (int)."""
    result = _int(value, field)
    assert result is not None
    if abs(result) > 10**11:
        raise ValidationError(f"{field}: Betrag zu groß")
    return result


def _month(value: Any, field: str, *, allow_none: bool = False) -> str | None:
    if value in (None, ""):
        if allow_none:
            return None
        raise ValidationError(f"{field}: Monat erwartet")
    if not isinstance(value, str) or not _MONTH_RE.match(value):
        raise ValidationError(f"{field}: Monat im Format JJJJ-MM erwartet")
    return value


def _date(value: Any, field: str = "Datum") -> str:
    if not isinstance(value, str) or not _DATE_RE.match(value):
        raise ValidationError(f"{field}: Datum im Format JJJJ-MM-TT erwartet")
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError as err:
        raise ValidationError(f"{field}: ungültiges Datum") from err
    return value


def _color(value: Any) -> str | None:
    if value in (None, ""):
        return None
    if not isinstance(value, str) or not _COLOR_RE.match(value):
        raise ValidationError("Farbe: #RRGGBB erwartet")
    return value.lower()


class Storage:
    """Thread-safe wrapper around one SQLite connection."""

    def __init__(self, path: str | Path) -> None:
        self._path = Path(path)
        self._lock = threading.RLock()
        self._conn: sqlite3.Connection | None = None
        self._batch = False

    def _commit(self) -> None:
        if not self._batch:
            self._c.commit()

    # ------------------------------------------------------------------ setup
    def open(self) -> None:
        """Open the database and apply migrations."""
        if str(self._path) != ":memory:":
            self._path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self._path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        self._conn = conn
        self._migrate()

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None

    def _migrate(self) -> None:
        conn = self._c
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            conn.executescript(SCHEMA)
            conn.execute("PRAGMA user_version = 1")
        if version < 2:
            # Zuordnung Person <-> Home-Assistant-Benutzer (Vorbelegung der Schnellerfassung)
            conn.execute("ALTER TABLE persons ADD COLUMN ha_user_id TEXT")
            conn.execute("PRAGMA user_version = 2")
        conn.commit()

    @property
    def _c(self) -> sqlite3.Connection:
        if self._conn is None:
            raise RuntimeError("Datenbank ist nicht geöffnet")
        return self._conn

    def _exists(self, table: str, row_id: Any) -> bool:
        if row_id is None:
            return True
        return (
            self._c.execute(f"SELECT 1 FROM {table} WHERE id = ?", (row_id,)).fetchone()
            is not None
        )

    def _ref(self, table: str, value: Any, field: str) -> int | None:
        row_id = _int(value, field, allow_none=True)
        if row_id is not None and not self._exists(table, row_id):
            raise ValidationError(f"{field}: unbekannte ID {row_id}")
        return row_id

    def log(self, user: str | None, action: str, details: dict | None = None) -> None:
        with self._lock:
            self._c.execute(
                "INSERT INTO log(at, user, action, details) VALUES (?, ?, ?, ?)",
                (_now(), user, action, json.dumps(details or {}, ensure_ascii=False)),
            )
            self._commit()

    # --------------------------------------------------------------- snapshot
    def is_empty(self) -> bool:
        with self._lock:
            for table in ("categories", "items", "transactions"):
                if self._c.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone():
                    return False
            return True

    def snapshot(self, *, with_transactions: bool = True) -> dict:
        """Return all master data, items (with amounts/overrides) and transactions."""
        with self._lock:
            c = self._c
            categories = [dict(r) for r in c.execute("SELECT * FROM categories ORDER BY sort, name")]
            persons = [dict(r) for r in c.execute("SELECT * FROM persons ORDER BY sort, name")]
            accounts = [dict(r) for r in c.execute("SELECT * FROM accounts ORDER BY sort, name")]
            items = []
            amounts: dict[int, list] = {}
            for r in c.execute("SELECT item_id, valid_from, amount FROM item_amounts ORDER BY valid_from"):
                amounts.setdefault(r["item_id"], []).append([r["valid_from"], r["amount"]])
            overrides: dict[int, dict] = {}
            override_notes: dict[int, dict] = {}
            for r in c.execute("SELECT item_id, month, amount, note FROM item_overrides ORDER BY month"):
                overrides.setdefault(r["item_id"], {})[r["month"]] = r["amount"]
                if r["note"]:
                    override_notes.setdefault(r["item_id"], {})[r["month"]] = r["note"]
            for r in c.execute("SELECT * FROM items ORDER BY sort, name"):
                item = dict(r)
                item["months"] = json.loads(item["months"]) if item["months"] else []
                item["active"] = bool(item["active"])
                item["amounts"] = amounts.get(item["id"], [])
                item["overrides"] = overrides.get(item["id"], {})
                item["override_notes"] = override_notes.get(item["id"], {})
                items.append(item)
            transactions: list[dict] = []
            if with_transactions:
                transactions = [
                    dict(r) for r in c.execute("SELECT * FROM transactions ORDER BY date, id")
                ]
            return {
                "categories": categories,
                "persons": persons,
                "accounts": accounts,
                "items": items,
                "transactions": transactions,
            }

    def transactions(self, year: int, month: int | None = None) -> list[dict]:
        with self._lock:
            prefix = f"{year:04d}-" if month is None else f"{year:04d}-{month:02d}-"
            return [
                dict(r)
                for r in self._c.execute(
                    "SELECT * FROM transactions WHERE date LIKE ? ORDER BY date DESC, id DESC",
                    (prefix + "%",),
                )
            ]

    def transaction(self, tx_id: int) -> dict | None:
        with self._lock:
            row = self._c.execute("SELECT * FROM transactions WHERE id=?", (tx_id,)).fetchone()
            return dict(row) if row else None

    def usage_since(self, since_date: str) -> tuple[dict[int, int], dict[int, int]]:
        """Count expenses per item and per category since *since_date* (YYYY-MM-DD)."""
        with self._lock:
            items = {
                r[0]: r[1]
                for r in self._c.execute(
                    "SELECT item_id, COUNT(*) FROM transactions WHERE date >= ? AND item_id IS NOT NULL "
                    "GROUP BY item_id",
                    (since_date,),
                )
            }
            cats = {
                r[0]: r[1]
                for r in self._c.execute(
                    "SELECT category_id, COUNT(*) FROM transactions WHERE date >= ? "
                    "AND category_id IS NOT NULL AND type = 'expense' GROUP BY category_id",
                    (since_date,),
                )
            }
            return items, cats

    # ------------------------------------------------------------ master data
    def save_category(self, data: dict) -> int:
        name = _str(data.get("name"), "Name", max_len=80)
        color = _color(data.get("color"))
        icon = _str(data.get("icon"), "Symbol", required=False, max_len=80) or None
        sort = _int(data.get("sort", 0), "Reihenfolge") or 0
        with self._lock:
            if data.get("id"):
                cat_id = self._ref("categories", data["id"], "Bereich")
                self._c.execute(
                    "UPDATE categories SET name=?, color=?, icon=?, sort=? WHERE id=?",
                    (name, color, icon, sort, cat_id),
                )
            else:
                cur = self._c.execute(
                    "INSERT INTO categories(name, color, icon, sort) VALUES (?, ?, ?, ?)",
                    (name, color, icon, sort),
                )
                cat_id = cur.lastrowid
            self._commit()
            return int(cat_id)

    def delete_category(self, cat_id: int) -> None:
        with self._lock:
            used = self._c.execute(
                "SELECT (SELECT COUNT(*) FROM items WHERE category_id=?) + "
                "(SELECT COUNT(*) FROM transactions WHERE category_id=?)",
                (cat_id, cat_id),
            ).fetchone()[0]
            if used:
                raise ValidationError(
                    "Bereich wird noch von Posten oder Ausgaben verwendet; erst verschieben"
                )
            self._c.execute("DELETE FROM categories WHERE id=?", (cat_id,))
            self._commit()

    def save_person(self, data: dict) -> int:
        name = _str(data.get("name"), "Name", max_len=60)
        color = _color(data.get("color"))
        sort = _int(data.get("sort", 0), "Reihenfolge") or 0
        ha_user_id = _str(data.get("ha_user_id"), "HA-Benutzer", required=False, max_len=64) or None
        with self._lock:
            if ha_user_id:
                # ein HA-Benutzer gehört höchstens zu einer Person
                self._c.execute(
                    "UPDATE persons SET ha_user_id=NULL WHERE ha_user_id=? AND id IS NOT ?",
                    (ha_user_id, data.get("id")),
                )
            if data.get("id"):
                pid = self._ref("persons", data["id"], "Person")
                self._c.execute(
                    "UPDATE persons SET name=?, color=?, sort=?, ha_user_id=? WHERE id=?",
                    (name, color, sort, ha_user_id, pid),
                )
            else:
                pid = self._c.execute(
                    "INSERT INTO persons(name, color, sort, ha_user_id) VALUES (?, ?, ?, ?)",
                    (name, color, sort, ha_user_id),
                ).lastrowid
            self._commit()
            return int(pid)

    def delete_person(self, pid: int) -> None:
        with self._lock:
            self._c.execute("DELETE FROM persons WHERE id=?", (pid,))
            self._commit()

    def save_account(self, data: dict) -> int:
        name = _str(data.get("name"), "Name", max_len=80)
        kind = data.get("kind", "shared")
        if kind not in ACCOUNT_KINDS:
            raise ValidationError("Kontoart: gemeinsam oder privat")
        sort = _int(data.get("sort", 0), "Reihenfolge") or 0
        with self._lock:
            person_id = self._ref("persons", data.get("person_id"), "Inhaber")
            if data.get("id"):
                aid = self._ref("accounts", data["id"], "Konto")
                self._c.execute(
                    "UPDATE accounts SET name=?, kind=?, person_id=?, sort=? WHERE id=?",
                    (name, kind, person_id, sort, aid),
                )
            else:
                aid = self._c.execute(
                    "INSERT INTO accounts(name, kind, person_id, sort) VALUES (?, ?, ?, ?)",
                    (name, kind, person_id, sort),
                ).lastrowid
            self._commit()
            return int(aid)

    def delete_account(self, aid: int) -> None:
        with self._lock:
            self._c.execute("DELETE FROM accounts WHERE id=?", (aid,))
            self._commit()

    # ------------------------------------------------------------------ items
    def save_item(self, data: dict) -> int:
        """Create or update an item. For new items 'amount' (cents) and 'valid_from' set the first amount."""
        name = _str(data.get("name"), "Name", max_len=120)
        item_type = data.get("type", TYPE_EXPENSE)
        if item_type not in ITEM_TYPES:
            raise ValidationError("Typ: Ausgabe, Einnahme oder Umbuchung")
        kind = data.get("kind", KIND_FIXED)
        if kind not in ITEM_KINDS:
            raise ValidationError("Art: fix oder variabel")
        interval = _int(data.get("interval", 1), "Rhythmus")
        if interval not in INTERVALS:
            raise ValidationError("Rhythmus: 1, 2, 3, 6, 12 Monate oder freie Monate")
        start_month = _int(data.get("start_month"), "Fälligkeitsmonat", allow_none=True)
        if start_month is not None and not 1 <= start_month <= 12:
            raise ValidationError("Fälligkeitsmonat: 1 bis 12")
        months = data.get("months") or []
        if not isinstance(months, list) or any(
            not isinstance(m, int) or not 1 <= m <= 12 for m in months
        ):
            raise ValidationError("Monate: Liste von 1 bis 12")
        months = sorted(set(months))
        if interval == 0 and not months:
            raise ValidationError("Freie Monate: mindestens einen Monat wählen")
        begin = _month(data.get("begin"), "Beginn", allow_none=True)
        end = _month(data.get("end"), "Ende", allow_none=True)
        if begin and end and end < begin:
            raise ValidationError("Ende liegt vor dem Beginn")
        note = _str(data.get("note"), "Notiz", required=False, max_len=500)
        sort = _int(data.get("sort", 0), "Reihenfolge") or 0
        active = bool(data.get("active", True))

        with self._lock:
            category_id = self._ref("categories", data.get("category_id"), "Bereich")
            person_id = self._ref("persons", data.get("person_id"), "Person")
            account_id = self._ref("accounts", data.get("account_id"), "Konto")
            target_id = self._ref("accounts", data.get("target_account_id"), "Zielkonto")
            if item_type == TYPE_TRANSFER and (account_id is None or target_id is None):
                raise ValidationError("Umbuchung: Von- und Zielkonto angeben")
            if item_type != TYPE_TRANSFER:
                target_id = None
            values = (
                name, item_type, kind, category_id, person_id, account_id, target_id,
                interval, start_month if interval not in (0, 1) else None,
                json.dumps(months) if interval == 0 else None,
                begin, end, note, sort, int(active),
            )
            if data.get("id"):
                item_id = self._ref("items", data["id"], "Posten")
                self._c.execute(
                    "UPDATE items SET name=?, type=?, kind=?, category_id=?, person_id=?, "
                    "account_id=?, target_account_id=?, interval=?, start_month=?, months=?, "
                    "begin=?, end=?, note=?, sort=?, active=? WHERE id=?",
                    (*values, item_id),
                )
            else:
                item_id = self._c.execute(
                    "INSERT INTO items(name, type, kind, category_id, person_id, account_id, "
                    "target_account_id, interval, start_month, months, begin, end, note, sort, "
                    "active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    values,
                ).lastrowid
                if data.get("amount") is not None:
                    valid_from = _month(data.get("valid_from") or begin, "Gültig ab", allow_none=True)
                    self._c.execute(
                        "INSERT INTO item_amounts(item_id, valid_from, amount) VALUES (?, ?, ?)",
                        (item_id, valid_from or "1900-01", _cents(data["amount"])),
                    )
            self._commit()
            return int(item_id)

    def delete_item(self, item_id: int) -> None:
        with self._lock:
            self._c.execute("DELETE FROM items WHERE id=?", (item_id,))
            self._commit()

    def set_amount(self, item_id: int, valid_from: str, amount: int) -> None:
        """Set the amount valid from a month (insert or replace)."""
        valid_from = _month(valid_from, "Gültig ab")
        amount = _cents(amount)
        with self._lock:
            self._ref("items", item_id, "Posten")
            self._c.execute(
                "INSERT INTO item_amounts(item_id, valid_from, amount) VALUES (?, ?, ?) "
                "ON CONFLICT(item_id, valid_from) DO UPDATE SET amount=excluded.amount",
                (item_id, valid_from, amount),
            )
            self._commit()

    def correct_amount(self, item_id: int, valid_from: str, amount: int) -> None:
        """Change the amount of the entry that is valid in *valid_from*, without new history."""
        valid_from = _month(valid_from, "Monat")
        amount = _cents(amount)
        with self._lock:
            self._ref("items", item_id, "Posten")
            row = self._c.execute(
                "SELECT id FROM item_amounts WHERE item_id=? AND valid_from<=? "
                "ORDER BY valid_from DESC LIMIT 1",
                (item_id, valid_from),
            ).fetchone()
            if row is None:
                row = self._c.execute(
                    "SELECT id FROM item_amounts WHERE item_id=? ORDER BY valid_from LIMIT 1",
                    (item_id,),
                ).fetchone()
            if row is None:
                self._c.execute(
                    "INSERT INTO item_amounts(item_id, valid_from, amount) VALUES (?, '1900-01', ?)",
                    (item_id, amount),
                )
            else:
                self._c.execute("UPDATE item_amounts SET amount=? WHERE id=?", (amount, row["id"]))
            self._commit()

    def delete_amount(self, item_id: int, valid_from: str) -> None:
        with self._lock:
            count = self._c.execute(
                "SELECT COUNT(*) FROM item_amounts WHERE item_id=?", (item_id,)
            ).fetchone()[0]
            if count <= 1:
                raise ValidationError("Der letzte Betrag kann nicht gelöscht werden")
            self._c.execute(
                "DELETE FROM item_amounts WHERE item_id=? AND valid_from=?", (item_id, valid_from)
            )
            self._commit()

    def set_override(self, item_id: int, month: str, amount: int | None, note: str = "") -> None:
        """Set (or with amount None remove) the value of an item in a single month."""
        month = _month(month, "Monat")
        note = _str(note, "Notiz", required=False, max_len=200)
        with self._lock:
            self._ref("items", item_id, "Posten")
            if amount is None:
                self._c.execute(
                    "DELETE FROM item_overrides WHERE item_id=? AND month=?", (item_id, month)
                )
            else:
                self._c.execute(
                    "INSERT INTO item_overrides(item_id, month, amount, note) VALUES (?, ?, ?, ?) "
                    "ON CONFLICT(item_id, month) DO UPDATE SET amount=excluded.amount, note=excluded.note",
                    (item_id, month, _cents(amount), note),
                )
            self._commit()

    # ----------------------------------------------------------- transactions
    def save_transaction(self, data: dict, user: str | None = None) -> int:
        tx_date = _date(data.get("date"))
        amount = _cents(data.get("amount"))
        tx_type = data.get("type", TYPE_EXPENSE)
        if tx_type not in (TYPE_EXPENSE, TYPE_INCOME):
            raise ValidationError("Typ: Ausgabe oder Einnahme")
        note = _str(data.get("note"), "Notiz", required=False, max_len=300)
        source = data.get("source", "manual")
        if source not in ("manual", "service", "import"):
            source = "manual"
        with self._lock:
            category_id = self._ref("categories", data.get("category_id"), "Bereich")
            item_id = self._ref("items", data.get("item_id"), "Posten")
            person_id = self._ref("persons", data.get("person_id"), "Person")
            account_id = self._ref("accounts", data.get("account_id"), "Konto")
            if item_id is not None:
                item = self._c.execute(
                    "SELECT kind, type, category_id FROM items WHERE id=?", (item_id,)
                ).fetchone()
                if item["kind"] != KIND_VARIABLE or item["type"] != TYPE_EXPENSE:
                    raise ValidationError("Nur variable Ausgaben-Posten können Ist-Werte bekommen")
                category_id = item["category_id"]
            if tx_type == TYPE_EXPENSE and category_id is None:
                raise ValidationError("Bereich: bitte auswählen")
            values = (tx_date, amount, tx_type, category_id, item_id, person_id, account_id, note)
            if data.get("id"):
                tx_id = self._ref("transactions", data["id"], "Ausgabe")
                self._c.execute(
                    "UPDATE transactions SET date=?, amount=?, type=?, category_id=?, item_id=?, "
                    "person_id=?, account_id=?, note=? WHERE id=?",
                    (*values, tx_id),
                )
            else:
                tx_id = self._c.execute(
                    "INSERT INTO transactions(date, amount, type, category_id, item_id, person_id, "
                    "account_id, note, source, created_by, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (*values, source, user, _now()),
                ).lastrowid
            self._commit()
            return int(tx_id)

    def delete_transaction(self, tx_id: int) -> None:
        with self._lock:
            self._c.execute("DELETE FROM transactions WHERE id=?", (tx_id,))
            self._commit()

    # ---------------------------------------------------------- import/export
    def export_data(self) -> dict:
        snap = self.snapshot()
        for item in snap["items"]:
            item.pop("override_notes", None)
            item["overrides"] = [
                {"month": m, "amount": a} for m, a in sorted(item["overrides"].items())
            ]
        return {
            "format": EXPORT_FORMAT,
            "version": EXPORT_VERSION,
            "exported_at": _now(),
            **snap,
        }

    def import_data(self, payload: dict, user: str | None = None) -> dict:
        """Replace all data with *payload* (export format). Returns counts."""
        if not isinstance(payload, dict) or payload.get("format") != EXPORT_FORMAT:
            raise ValidationError("Keine Haushaltsfinanzen-Datei (format fehlt)")
        if payload.get("version") != EXPORT_VERSION:
            raise ValidationError("Nicht unterstützte Dateiversion")
        with self._lock:
            c = self._c
            c.execute("BEGIN")
            self._batch = True
            try:
                for table in (
                    "transactions", "item_overrides", "item_amounts", "items",
                    "accounts", "persons", "categories",
                ):
                    c.execute(f"DELETE FROM {table}")
                maps: dict[str, dict[Any, int]] = {"cat": {}, "person": {}, "account": {}, "item": {}}
                for cat in payload.get("categories", []):
                    maps["cat"][cat["id"]] = self.save_category({**cat, "id": None})
                for person in payload.get("persons", []):
                    maps["person"][person["id"]] = self.save_person({**person, "id": None})
                for acc in payload.get("accounts", []):
                    maps["account"][acc["id"]] = self.save_account(
                        {**acc, "id": None, "person_id": maps["person"].get(acc.get("person_id"))}
                    )
                for item in payload.get("items", []):
                    new_id = self.save_item(
                        {
                            **item,
                            "id": None,
                            "amount": None,
                            "category_id": maps["cat"].get(item.get("category_id")),
                            "person_id": maps["person"].get(item.get("person_id")),
                            "account_id": maps["account"].get(item.get("account_id")),
                            "target_account_id": maps["account"].get(item.get("target_account_id")),
                        }
                    )
                    maps["item"][item["id"]] = new_id
                    for valid_from, amount in item.get("amounts", []):
                        self.set_amount(new_id, valid_from, amount)
                    for ov in item.get("overrides", []):
                        self.set_override(new_id, ov["month"], ov["amount"], ov.get("note", ""))
                count_tx = 0
                for tx in payload.get("transactions", []):
                    self.save_transaction(
                        {
                            **tx,
                            "id": None,
                            "category_id": maps["cat"].get(tx.get("category_id")),
                            "item_id": maps["item"].get(tx.get("item_id")),
                            "person_id": maps["person"].get(tx.get("person_id")),
                            "account_id": maps["account"].get(tx.get("account_id")),
                            "source": "import",
                        },
                        user=tx.get("created_by") or user,
                    )
                    count_tx += 1
            except Exception:
                c.rollback()
                raise
            finally:
                self._batch = False
            c.commit()
            return {
                "categories": len(maps["cat"]),
                "persons": len(maps["person"]),
                "accounts": len(maps["account"]),
                "items": len(maps["item"]),
                "transactions": count_tx,
            }
