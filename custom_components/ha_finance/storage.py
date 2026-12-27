"""SQLite-Speicher der Haushaltsfinanzen.

Alle Methoden sind blockierend und laufen in Home Assistant im Executor.
Beträge werden als ganze Cent gespeichert, Monate als 'YYYY-MM'.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import threading
from datetime import date as _date_cls, datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from .analysis import (
    KIND_CASH, KIND_FIXED, KIND_VARIABLE, TYPE_EXPENSE, TYPE_INCOME, TYPE_TRANSFER, expand_splits,
)

SCHEMA_VERSION = 11
EXPORT_FORMAT = "ha_finance"
EXPORT_VERSION = 1
TRANSFER_NOTE = "aus Kontoimport"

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


def _excluded(value: Any) -> int:
    """0 = normal, 1 = nicht auswerten (Anlagen), 2 = Ausgleich zwischen eigenen Konten."""
    if value in (2, "2", "internal"):
        return 2
    return int(bool(value)) if not isinstance(value, str) else int(value not in ("", "0", "false"))
ITEM_KINDS = {KIND_FIXED, KIND_VARIABLE, KIND_CASH}
INTERVALS = {0, 1, 2, 3, 6, 12}
ACCOUNT_KINDS = {"shared", "private", "cash", "credit"}
MAX_SPLITS = 30
_CARD_NAME = re.compile(
    r"kredit|\bvisa\b|master\s*card|\bamex\b|american express|norwegian|barclay|hanseatic|advanzia|\bkarte\b", re.IGNORECASE
)
_SAVINGS_NAME = re.compile(r"spar|tagesgeld|festgeld|depot", re.IGNORECASE)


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


def _tax(value: Any) -> int | None:
    """Steuer-Kennzeichen: None = ungeprüft, sonst 0/1."""
    if value is None or value == "":
        return None
    if isinstance(value, bool) or value in (0, 1):
        return int(bool(value))
    raise ValidationError("Steuer: ja, nein oder offen")


def _norm_text(text: Any) -> str:
    return " ".join(re.sub(r"[^\w]+", " ", str(text or "").casefold()).split())


def import_fingerprint(row: dict) -> str:
    """Schlüssel einer Kontobuchung: Datum, Betrag, Typ, Konto, Gegenpartei, Verwendungszweck.

    Liefert die Bank eine eindeutige Referenz (ref), zählt nur diese mit dem Konto.
    """
    if row.get("ref"):
        base = f"ref|{row.get('account_id')}|{_norm_text(row['ref'])}"
    else:
        base = "|".join([
            str(row.get("date")), str(row.get("amount")), str(row.get("type", TYPE_EXPENSE)),
            str(row.get("account_id")), _norm_text(row.get("counterparty")), _norm_text(row.get("note")),
        ])
    digest = hashlib.sha1(base.encode("utf-8")).hexdigest()[:24]
    # aus Bildschirmfotos gelesen (Texterkennung): eigener Präfix, damit spätere Vergleiche
    # großzügiger sind (Datum und Text können vom CSV der Bank abweichen)
    return f"ocr:{digest}" if row.get("origin") == "ocr" else digest


def _loose(key: Any) -> bool:
    """Schlüssel einer per Texterkennung erfassten Buchung."""
    return isinstance(key, str) and key.startswith("ocr:")


def normalize_iban(value: Any) -> str | None:
    text = re.sub(r"\s+", "", str(value or "")).upper()
    if not text:
        return None
    if not re.fullmatch(r"[A-Z]{2}\d{2}[A-Z0-9]{10,30}", text):
        raise ValidationError("IBAN: ungültiges Format")
    return text


def rule_pattern(text: Any) -> str:
    """Vergleichsform einer Gegenpartei für Regeln (ohne Satzzeichen, Rechtsform, Ziffernfolgen)."""
    norm = _norm_text(text)
    norm = re.sub(r"\b(gmbh|ag|se|kg|ohg|ug|ev|e v|co|mbh|sagt danke|danke)\b", " ", norm)
    norm = re.sub(r"\b\d{4,}\b", " ", norm)
    return " ".join(norm.split())[:80]


SIMILAR_DAYS = 3  # manuell erfasste Ausgaben werden oft Tage später abgebucht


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
        if version < 3:
            # Steuer-Kennzeichen (NULL = ungeprüft, 1 = relevant, 0 = nicht relevant)
            conn.execute("ALTER TABLE items ADD COLUMN tax INTEGER")
            conn.execute("ALTER TABLE transactions ADD COLUMN tax INTEGER")
            # Kontoimport: Gegenpartei und Dubletten-Schlüssel
            conn.execute("ALTER TABLE transactions ADD COLUMN counterparty TEXT NOT NULL DEFAULT ''")
            conn.execute("ALTER TABLE transactions ADD COLUMN import_key TEXT")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS import_keys ("
                "key TEXT PRIMARY KEY, first_seen TEXT NOT NULL, tx_id INTEGER, "
                "status TEXT NOT NULL DEFAULT 'imported')"
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_transactions_amount ON transactions(amount)")
            conn.execute("PRAGMA user_version = 3")
        if version < 4:
            # Kontoimport: eigene IBANs (Umbuchungen erkennen) und Zuordnungsregeln
            conn.execute("ALTER TABLE accounts ADD COLUMN iban TEXT")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS import_rules ("
                "id INTEGER PRIMARY KEY, pattern TEXT NOT NULL UNIQUE, "
                "item_id INTEGER REFERENCES items(id) ON DELETE CASCADE, "
                "category_id INTEGER REFERENCES categories(id) ON DELETE CASCADE, "
                "person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL, "
                "tax INTEGER, action TEXT NOT NULL DEFAULT 'assign', created_at TEXT NOT NULL)"
            )
            conn.execute("PRAGMA user_version = 4")
        if version < 5:
            # Bereiche außerhalb der Auswertung (z. B. Anlagen) und Import-Protokoll je Konto
            conn.execute("ALTER TABLE categories ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS import_runs ("
                "id INTEGER PRIMARY KEY, at TEXT NOT NULL, account_id INTEGER, file_name TEXT, "
                "first_date TEXT, last_date TEXT, rows INTEGER, imported INTEGER, duplicates INTEGER, "
                "skipped INTEGER, user TEXT)"
            )
            conn.execute("PRAGMA user_version = 5")
        if version < 6:
            # einmalige/unregelmäßige Posten: keine Hochrechnung in Prognosen
            conn.execute("ALTER TABLE items ADD COLUMN irregular INTEGER NOT NULL DEFAULT 0")
            conn.execute("PRAGMA user_version = 6")
        if version < 7:
            # Kontoimport: eigene Umbuchungen als Ist-Wert eines Umbuchungs-Postens (je Zeile gemerkt,
            # damit der Monatswert die Summe der Zeilen ist und ein Konto pro Umbuchung zählt)
            conn.execute(
                "CREATE TABLE IF NOT EXISTS import_transfers ("
                "key TEXT PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, "
                "month TEXT NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL, account_id INTEGER, "
                "created_at TEXT NOT NULL)"
            )
            conn.execute("PRAGMA user_version = 7")
        if version < 8:
            # ausgeblendete Vorschläge (wiederkehrende Zahlungen) und verknüpfte Amazon-Lieferungen
            conn.execute(
                "CREATE TABLE IF NOT EXISTS dismissed (key TEXT PRIMARY KEY, kind TEXT NOT NULL, created_at TEXT NOT NULL)"
            )
            conn.execute(
                "CREATE TABLE IF NOT EXISTS amazon_links ("
                "key TEXT PRIMARY KEY, order_id TEXT NOT NULL, "
                "tx_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE, created_at TEXT NOT NULL)"
            )
            conn.execute("PRAGMA user_version = 8")
        if version < 9:
            # Kontostand zum Stichtag (Abgleich der erfassten Bewegungen)
            conn.execute(
                "CREATE TABLE IF NOT EXISTS account_balances ("
                "id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, "
                "date TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, "
                "UNIQUE(account_id, date))"
            )
            conn.execute("PRAGMA user_version = 9")
        if version < 10:
            # Buchung auf mehrere Bereiche/Posten aufgeteilt (die Buchung selbst bleibt unverändert)
            conn.execute(
                "CREATE TABLE IF NOT EXISTS transaction_splits ("
                "id INTEGER PRIMARY KEY, tx_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE, "
                "pos INTEGER NOT NULL, amount INTEGER NOT NULL, "
                "category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL, "
                "item_id INTEGER REFERENCES items(id) ON DELETE SET NULL, "
                "person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL, note TEXT NOT NULL DEFAULT '')"
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_splits_tx ON transaction_splits(tx_id)")
            # Kreditkarten gehören zu dem Konto, von dem sie abgebucht werden
            conn.execute("ALTER TABLE accounts ADD COLUMN parent_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL")
            self._guess_cards()
            conn.execute("PRAGMA user_version = 10")
        if version < 11:
            # Buchung <-> Dokument in Paperless-ngx (Kontoauszug, aus dem sie stammt)
            conn.execute(
                "CREATE TABLE IF NOT EXISTS document_links ("
                "tx_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE, "
                "document_id INTEGER NOT NULL, title TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, "
                "PRIMARY KEY(tx_id, document_id))"
            )
            conn.execute("PRAGMA user_version = 11")
        conn.commit()

    def _guess_cards(self) -> None:
        """Vorhandene Konten, die dem Namen nach Kreditkarten sind, dem Girokonto des Inhabers unterordnen.

        Nur bei eindeutigem Inhaber (eingetragen oder im Namen); sonst bleibt das Konto, wie es ist.
        """
        c = self._c
        persons = [dict(r) for r in c.execute("SELECT id, name FROM persons")]
        accounts = [dict(r) for r in c.execute("SELECT * FROM accounts ORDER BY sort, id")]

        def owner(acc: dict) -> int | None:
            if acc["person_id"] is not None:
                return acc["person_id"]
            words = _norm_text(acc["name"]).split()
            found = [p["id"] for p in persons if _norm_text(p["name"]) in words]
            return found[0] if len(found) == 1 else None

        cards = [a for a in accounts if a["kind"] != "cash" and _CARD_NAME.search(a["name"])]
        card_ids = {a["id"] for a in cards}
        for card in cards:
            pid = owner(card)
            mains = [
                a for a in accounts
                if a["id"] not in card_ids and a["kind"] == "private" and not _SAVINGS_NAME.search(a["name"])
                and pid is not None and owner(a) == pid
            ]
            if len(mains) == 1:
                c.execute("UPDATE accounts SET kind='credit', parent_id=? WHERE id=?", (mains[0]["id"], card["id"]))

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
                item["irregular"] = bool(item.get("irregular"))
                item["amounts"] = amounts.get(item["id"], [])
                item["overrides"] = overrides.get(item["id"], {})
                item["override_notes"] = override_notes.get(item["id"], {})
                items.append(item)
            transactions: list[dict] = []
            if with_transactions:
                transactions = self._with_splits(
                    dict(r) for r in c.execute("SELECT * FROM transactions ORDER BY date, id")
                )
            return {
                "categories": categories,
                "persons": persons,
                "accounts": accounts,
                "items": items,
                "transactions": transactions,
            }

    def _with_splits(self, rows: Iterable[dict]) -> list[dict]:
        """Aufgeteilte Buchungen bekommen ihre Teile als Liste 'splits' (fehlt bei allen anderen)."""
        rows = list(rows)
        splits: dict[int, list[dict]] = {}
        for r in self._c.execute("SELECT * FROM transaction_splits ORDER BY tx_id, pos"):
            splits.setdefault(r["tx_id"], []).append(
                {k: r[k] for k in ("amount", "category_id", "item_id", "person_id", "note")}
            )
        for row in rows:
            if row["id"] in splits:
                row["splits"] = splits[row["id"]]
        return rows

    def transactions(self, year: int, month: int | None = None) -> list[dict]:
        with self._lock:
            prefix = f"{year:04d}-" if month is None else f"{year:04d}-{month:02d}-"
            return self._with_splits(
                dict(r)
                for r in self._c.execute(
                    "SELECT * FROM transactions WHERE date LIKE ? ORDER BY date DESC, id DESC",
                    (prefix + "%",),
                )
            )

    def item_transactions(self, item_id: int, year: int | None = None, limit: int = 300) -> dict:
        """Buchungen eines Postens (neueste zuerst) und offene Einzelausgaben seines Bereichs im Jahr."""
        with self._lock:
            item = self._c.execute("SELECT id, category_id, type FROM items WHERE id=?", (item_id,)).fetchone()
            if item is None:
                raise ValidationError(f"Posten: unbekannte ID {item_id}")
            def parts(where: str, params: tuple) -> list[dict]:
                return expand_splits(self._with_splits(dict(r) for r in self._c.execute(
                    f"SELECT * FROM transactions WHERE {where} ORDER BY date DESC, id DESC LIMIT ?", (*params, limit))))

            booked = [t for t in parts(
                "item_id=? OR id IN (SELECT tx_id FROM transaction_splits WHERE item_id=?)", (item_id, item_id)
            ) if t["item_id"] == item_id]
            singles = []
            if item["category_id"] is not None and year:
                # aufgeteilte Buchungen fehlen hier: ihre Teile werden im Buchungsfenster zugeordnet
                singles = [t for t in parts(
                    "item_id IS NULL AND category_id=? AND type=? AND date LIKE ? "
                    "AND id NOT IN (SELECT tx_id FROM transaction_splits)",
                    (item["category_id"], item["type"], f"{int(year):04d}-%"))]
            return {"booked": booked, "singles": singles}

    def search_transactions(self, query: str, limit: int = 200) -> list[dict]:
        """Buchungen über alle Monate nach Text (Notiz, Gegenpartei) oder Betrag."""
        text = str(query or "").strip()
        if len(text) < 2:
            return []
        like = f"%{text}%"
        cents = None
        m = re.fullmatch(r"(\d+)(?:[.,](\d{1,2}))?", text)
        if m:
            cents = int(m.group(1)) * 100 + int((m.group(2) or "0").ljust(2, "0"))
        with self._lock:
            return self._with_splits(dict(r) for r in self._c.execute(
                "SELECT t.* FROM transactions t LEFT JOIN items i ON i.id = t.item_id "
                "WHERE t.note LIKE ? OR t.counterparty LIKE ? OR i.name LIKE ? OR t.amount = ? "
                "OR t.id IN (SELECT s.tx_id FROM transaction_splits s LEFT JOIN items si ON si.id = s.item_id "
                "WHERE s.note LIKE ? OR si.name LIKE ? OR s.amount = ?) "
                "ORDER BY t.date DESC, t.id DESC LIMIT ?",
                (like, like, like, cents if cents is not None else -1,
                 like, like, cents if cents is not None else -1, limit),
            ))

    def transaction(self, tx_id: int) -> dict | None:
        with self._lock:
            row = self._c.execute("SELECT * FROM transactions WHERE id=?", (tx_id,)).fetchone()
            if row is None:
                return None
            tx = self._with_splits([dict(row)])[0]
            tx["documents"] = [dict(r) for r in self._c.execute(
                "SELECT document_id AS id, title FROM document_links WHERE tx_id=? ORDER BY document_id", (tx_id,)
            )]
            return tx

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
            if "excluded" in data:
                self._c.execute("UPDATE categories SET excluded=? WHERE id=?", (_excluded(data["excluded"]), cat_id))
            self._commit()
            return int(cat_id)

    def delete_category(self, cat_id: int) -> None:
        with self._lock:
            used = self._c.execute(
                "SELECT (SELECT COUNT(*) FROM items WHERE category_id=?) + "
                "(SELECT COUNT(*) FROM transactions WHERE category_id=?) + "
                "(SELECT COUNT(*) FROM transaction_splits WHERE category_id=?)",
                (cat_id, cat_id, cat_id),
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
            raise ValidationError("Kontoart: gemeinsam, privat, Kreditkarte oder Bargeld")
        sort = _int(data.get("sort", 0), "Reihenfolge") or 0
        iban = normalize_iban(data.get("iban"))
        with self._lock:
            person_id = self._ref("persons", data.get("person_id"), "Inhaber")
            parent_id = self._ref("accounts", data.get("parent_id"), "Abrechnungskonto") if kind == "credit" else None
            if parent_id is not None:
                parent = self._c.execute("SELECT kind FROM accounts WHERE id=?", (parent_id,)).fetchone()
                if parent_id == data.get("id") or parent["kind"] in ("credit", "cash"):
                    raise ValidationError("Abrechnungskonto: ein Girokonto wählen")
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
            if kind != "credit" or "parent_id" in data:
                self._c.execute("UPDATE accounts SET parent_id=? WHERE id=?", (parent_id, aid))
            if kind in ("credit", "cash"):
                # Karten hängen an einem Girokonto, nicht an einer Karte oder am Bargeld
                self._c.execute("UPDATE accounts SET parent_id=NULL WHERE parent_id=?", (aid,))
            if "iban" in data:
                self._c.execute("UPDATE accounts SET iban=? WHERE id=?", (iban, aid))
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
            raise ValidationError("Art: fix, variabel oder Bargeldabhebung")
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
        tax = _tax(data.get("tax"))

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
                if "tax" in data:
                    self._c.execute("UPDATE items SET tax=? WHERE id=?", (tax, item_id))
                if "irregular" in data:
                    self._c.execute("UPDATE items SET irregular=? WHERE id=?", (int(bool(data["irregular"])), item_id))
            else:
                item_id = self._c.execute(
                    "INSERT INTO items(name, type, kind, category_id, person_id, account_id, "
                    "target_account_id, interval, start_month, months, begin, end, note, sort, "
                    "active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    values,
                ).lastrowid
                self._c.execute("UPDATE items SET tax=?, irregular=? WHERE id=?",
                                (tax, int(bool(data.get("irregular"))), item_id))
                if data.get("amount") is not None:
                    valid_from = _month(data.get("valid_from") or begin, "Gültig ab", allow_none=True)
                    self._c.execute(
                        "INSERT INTO item_amounts(item_id, valid_from, amount) VALUES (?, ?, ?)",
                        (item_id, valid_from or "1900-01", _cents(data["amount"])),
                    )
            self._commit()
            return int(item_id)

    def patch_item(self, item_id: int, fields: dict) -> None:
        """Einzelne Felder eines Postens ändern; alles Übrige bleibt, geprüft wird wie beim Speichern."""
        with self._lock:
            row = self._c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
            if row is None:
                raise ValidationError(f"Posten: unbekannte ID {item_id}")
            item = dict(row)
            item["months"] = json.loads(item["months"]) if item["months"] else []
            item["active"] = bool(item["active"])
            allowed = {"irregular", "name", "kind", "category_id", "person_id", "account_id", "interval", "start_month",
                       "months", "begin", "end", "note", "active", "tax"}
            unknown = set(fields) - allowed
            if unknown:
                raise ValidationError(f"Posten: Feld nicht änderbar: {', '.join(sorted(unknown))}")
            self.save_item({**item, **fields})

    def bulk_assign(self, match: dict, target: dict) -> int:
        """Vorhandene Buchungen nach Gegenpartei/Zweck neu zuordnen (Regel rückwirkend anwenden)."""
        if not isinstance(match, dict) or not isinstance(target, dict):
            raise ValidationError("match und target: Objekte erwartet")
        try:
            cp_re = re.compile(match["counterparty"], re.IGNORECASE) if match.get("counterparty") else None
            note_re = re.compile(match["note"], re.IGNORECASE) if match.get("note") else None
        except re.error as err:
            raise ValidationError(f"Muster ungültig: {err}") from err
        if cp_re is None and note_re is None:
            raise ValidationError("match: Gegenpartei oder Zweck angeben")
        with self._lock:
            item_id = self._ref("items", target.get("item_id"), "Posten")
            category_id = self._ref("categories", target.get("category_id"), "Bereich")
            tx_type = match.get("type")
            if item_id is not None:
                item = self._c.execute("SELECT type, category_id FROM items WHERE id=?", (item_id,)).fetchone()
                if item["type"] == TYPE_TRANSFER:
                    raise ValidationError("Umbuchungs-Posten bekommen keine Buchungen")
                tx_type, category_id = item["type"], item["category_id"]
            count = 0
            split_ids = {r[0] for r in self._c.execute("SELECT DISTINCT tx_id FROM transaction_splits")}
            for tx in [dict(r) for r in self._c.execute("SELECT * FROM transactions")]:
                if tx["id"] in split_ids and "tax" not in target:
                    continue  # von Hand aufgeteilt: bleibt
                if tx_type and tx["type"] != tx_type:
                    continue
                if match.get("account_id") is not None and tx["account_id"] != match["account_id"]:
                    continue
                if match.get("min") is not None and tx["amount"] < match["min"]:
                    continue
                if match.get("max") is not None and tx["amount"] > match["max"]:
                    continue
                if cp_re and not cp_re.search(tx["counterparty"] or ""):
                    continue
                if note_re and not note_re.search(tx["note"] or ""):
                    continue
                if (item_id is not None or category_id is not None) and tx["id"] not in split_ids:
                    self._c.execute(
                        "UPDATE transactions SET item_id=?, category_id=? WHERE id=?",
                        (item_id, category_id, tx["id"]),
                    )
                if "tax" in target:
                    self._c.execute("UPDATE transactions SET tax=? WHERE id=?", (_tax(target["tax"]), tx["id"]))
                count += 1
            self._commit()
            return count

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
                if item["type"] == TYPE_TRANSFER or item["type"] != tx_type:
                    raise ValidationError("Ausgaben zählen auf Ausgaben-Posten, Einnahmen auf Einnahmen-Posten")
                category_id = item["category_id"]
            old = self.transaction(int(data["id"])) if data.get("id") else None
            splits = None  # None = Aufteilung unverändert lassen
            if data.get("splits"):
                splits = self._check_splits(data["splits"], amount, tx_type)
                # die Buchung selbst trägt die Zuordnung des größten Teils (Suche, Vorschläge beim Import)
                main = max(splits, key=lambda p: abs(p["amount"]))
                category_id, item_id = main["category_id"], main["item_id"]
            elif "splits" in data:
                splits = []
            elif old and old.get("splits") and (amount, tx_type, category_id, item_id) != (
                old["amount"], old["type"], old["category_id"], old["item_id"]
            ):
                raise ValidationError("Buchung ist aufgeteilt: Betrag und Zuordnung bitte im Fenster „Buchung“ ändern")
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
            if splits is not None:
                self._c.execute("DELETE FROM transaction_splits WHERE tx_id=?", (tx_id,))
                self._c.executemany(
                    "INSERT INTO transaction_splits(tx_id, pos, amount, category_id, item_id, person_id, note) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    [(tx_id, pos, p["amount"], p["category_id"], p["item_id"], p["person_id"], p["note"])
                     for pos, p in enumerate(splits)],
                )
            # nur ändern, was mitgeschickt wurde (das Formular kennt nicht alle Felder)
            if "tax" in data:
                self._c.execute("UPDATE transactions SET tax=? WHERE id=?", (_tax(data["tax"]), tx_id))
            if "counterparty" in data:
                self._c.execute(
                    "UPDATE transactions SET counterparty=? WHERE id=?",
                    (_str(data["counterparty"], "Gegenpartei", required=False, max_len=200), tx_id),
                )
            if data.get("import_key"):
                self._c.execute(
                    "UPDATE transactions SET import_key=? WHERE id=?", (str(data["import_key"])[:64], tx_id)
                )
            self._commit()
            return int(tx_id)

    def _check_splits(self, raw: Any, amount: int, tx_type: str) -> list[dict]:
        """Teile einer Buchung prüfen: mindestens zwei, jeder mit Bereich, Summe = Betrag der Buchung."""
        if tx_type != TYPE_EXPENSE:
            raise ValidationError("Aufteilen geht nur bei Ausgaben")
        if not isinstance(raw, list) or any(not isinstance(p, dict) for p in raw):
            raise ValidationError("Teile: Liste erwartet")
        if not 2 <= len(raw) <= MAX_SPLITS:
            raise ValidationError(f"Aufteilen: 2 bis {MAX_SPLITS} Teile")
        parts = []
        for number, p in enumerate(raw, 1):
            value = _cents(p.get("amount"), f"Teil {number}: Betrag")
            if value == 0:
                raise ValidationError(f"Teil {number}: Betrag fehlt")
            category_id = self._ref("categories", p.get("category_id"), f"Teil {number}: Bereich")
            item_id = self._ref("items", p.get("item_id"), f"Teil {number}: Posten")
            if item_id is not None:
                item = self._c.execute("SELECT type, category_id FROM items WHERE id=?", (item_id,)).fetchone()
                if item["type"] != TYPE_EXPENSE:
                    raise ValidationError(f"Teil {number}: Ausgaben zählen auf Ausgaben-Posten")
                category_id = item["category_id"]
            if category_id is None:
                raise ValidationError(f"Teil {number}: Bereich auswählen")
            parts.append({
                "amount": value, "category_id": category_id, "item_id": item_id,
                "person_id": self._ref("persons", p.get("person_id"), f"Teil {number}: Person"),
                "note": _str(p.get("note"), f"Teil {number}: Notiz", required=False, max_len=200),
            })
        if sum(p["amount"] for p in parts) != amount:
            raise ValidationError("Die Teile ergeben zusammen nicht den Betrag der Buchung")
        return parts

    def delete_transaction(self, tx_id: int) -> None:
        with self._lock:
            self._c.execute("DELETE FROM transactions WHERE id=?", (tx_id,))
            # Schlüssel bleibt bekannt: eine gelöschte Kontobuchung kommt beim nächsten Import nicht zurück
            self._c.execute("UPDATE import_keys SET tx_id=NULL, status='deleted' WHERE tx_id=?", (tx_id,))
            self._commit()

    # -------------------------------------------------------------- Steuer
    def set_tax(self, kind: str, ids: list, value: Any) -> int:
        """Steuer-Kennzeichen für Posten ('item') oder Buchungen ('transaction') setzen."""
        table = {"item": "items", "transaction": "transactions"}.get(kind)
        if table is None:
            raise ValidationError("Art: item oder transaction")
        if not isinstance(ids, list) or any(isinstance(i, bool) or not isinstance(i, int) for i in ids):
            raise ValidationError("ids: Liste von IDs erwartet")
        tax = _tax(value)
        with self._lock:
            for row_id in ids:
                self._c.execute(f"UPDATE {table} SET tax=? WHERE id=?", (tax, row_id))
            self._commit()
        return len(ids)

    # ------------------------------------------------------ Import-Protokoll
    def log_import(self, account_id: Any, file_name: Any, rows: list, counts: dict, user: str | None) -> None:
        dates = sorted(str(r.get("date")) for r in rows if isinstance(r, dict) and r.get("date"))
        with self._lock:
            self._c.execute(
                "INSERT INTO import_runs(at, account_id, file_name, first_date, last_date, rows, imported, "
                "duplicates, skipped, user) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (_now(), account_id, str(file_name or "")[:200], dates[0] if dates else None,
                 dates[-1] if dates else None, len(rows), counts.get("imported", 0) + counts.get("linked", 0) + counts.get("transfers", 0),
                 counts.get("duplicate", 0), counts.get("skipped", 0), user),
            )
            self._commit()

    def import_runs(self, limit: int = 30) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._c.execute(
                "SELECT * FROM import_runs ORDER BY id DESC LIMIT ?", (limit,)
            )]

    # ------------------------------------------------------------- Regeln
    def rules(self) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._c.execute("SELECT * FROM import_rules ORDER BY pattern")]

    def save_rule(self, data: dict) -> int:
        pattern = rule_pattern(data.get("pattern"))
        if len(pattern) < 3:
            raise ValidationError("Regel: Gegenpartei zu kurz")
        action = data.get("action") or "assign"
        if action not in ("assign", "skip"):
            raise ValidationError("Regel: zuordnen oder überspringen")
        with self._lock:
            item_id = self._ref("items", data.get("item_id"), "Posten")
            category_id = self._ref("categories", data.get("category_id"), "Bereich")
            person_id = self._ref("persons", data.get("person_id"), "Person")
            if action == "assign" and item_id is None and category_id is None:
                raise ValidationError("Regel: Posten oder Bereich angeben")
            self._c.execute(
                "INSERT INTO import_rules(pattern, item_id, category_id, person_id, tax, action, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(pattern) DO UPDATE SET item_id=excluded.item_id, "
                "category_id=excluded.category_id, person_id=excluded.person_id, tax=excluded.tax, "
                "action=excluded.action",
                (pattern, item_id, category_id, person_id, _tax(data.get("tax")), action, _now()),
            )
            rid = self._c.execute("SELECT id FROM import_rules WHERE pattern=?", (pattern,)).fetchone()[0]
            self._commit()
            return int(rid)

    def delete_rule(self, rule_id: int) -> None:
        with self._lock:
            self._c.execute("DELETE FROM import_rules WHERE id=?", (rule_id,))
            self._commit()

    # ---------------------------------------------------------- Kontoimport
    def import_transactions(self, rows: list, *, dry_run: bool = True, user: str | None = None) -> dict:
        """Kontobuchungen übernehmen, jede Zeile gegen alles bisher Erfasste geprüft.

        Status je Zeile:
        - 'duplicate': Schlüssel schon bekannt (auch wenn die Buchung inzwischen gelöscht,
          übersprungen oder ihr Posten archiviert wurde) -> wird nie erneut angelegt.
        - 'similar': gleiche Summe bei einer vorhandenen Buchung (manuell erfasst: ±3 Tage,
          importiert: gleicher Tag und gleiches Konto) -> nur mit action 'import' + force
          oder action 'link' (id der vorhandenen Buchung in link_id).
        - 'new': wird angelegt (action 'skip' merkt nur den Schlüssel, z. B. eigene Umbuchungen).
        """
        if not isinstance(rows, list):
            raise ValidationError("rows: Liste erwartet")
        with self._lock:
            c = self._c
            known = {r["key"]: dict(r) for r in c.execute("SELECT * FROM import_keys")}
            existing = [dict(r) for r in c.execute(
                "SELECT t.*, i.name AS item_name, i.active AS item_active FROM transactions t "
                "LEFT JOIN items i ON i.id = t.item_id"
            )]
            by_amount: dict[tuple, list[dict]] = {}
            for tx in existing:
                by_amount.setdefault((tx["amount"], tx["type"]), []).append(tx)
            by_id = {tx["id"]: tx for tx in existing}
            used: set[int] = set()
            seen: dict[str, int] = {}
            report = []
            counts = {"new": 0, "duplicate": 0, "similar": 0, "imported": 0, "linked": 0, "skipped": 0,
                      "transfers": 0}
            touched: set[int] = set()  # Umbuchungs-Posten, deren Monatswerte neu berechnet werden
            c.execute("BEGIN")
            self._batch = True
            try:
                for index, raw in enumerate(rows):
                    if not isinstance(raw, dict):
                        raise ValidationError(f"Zeile {index + 1}: Objekt erwartet")
                    row = dict(raw)
                    row["date"] = _date(row.get("date"), f"Zeile {index + 1}: Datum")
                    row["amount"] = _cents(row.get("amount"), f"Zeile {index + 1}: Betrag")
                    row.setdefault("type", TYPE_EXPENSE)
                    base = import_fingerprint(row)
                    # identische Zeilen in einer Datei sind echte Mehrfachbuchungen: durchzählen
                    seen[base] = seen.get(base, 0) + 1
                    key = f"{base}#{seen[base]}"
                    entry: dict[str, Any] = {"index": index, "key": key, "status": "new", "existing": None}
                    if key in known:
                        entry["status"] = "duplicate"
                        old = by_id.get(known[key]["tx_id"])
                        entry["existing"] = _brief(old) if old else {"id": None, "state": known[key]["status"]}
                    else:
                        day = _date_cls.fromisoformat(row["date"])
                        for tx in by_amount.get((row["amount"], row["type"]), []):
                            if tx["id"] in used:
                                continue
                            gap = abs((_date_cls.fromisoformat(tx["date"]) - day).days)
                            same_acc = (
                                tx["account_id"] is None or row.get("account_id") is None
                                or tx["account_id"] == row.get("account_id")
                            )
                            loose = _loose(tx["import_key"]) or row.get("origin") == "ocr"
                            if (tx["import_key"] is None and gap <= SIMILAR_DAYS) or (
                                tx["import_key"] is not None and same_acc
                                and (gap == 0 or (loose and gap <= SIMILAR_DAYS))
                            ):
                                entry["status"] = "similar"
                                entry["existing"] = _brief(tx)
                                used.add(tx["id"])
                                break
                    counts[entry["status"]] += 1
                    report.append(entry)
                    if dry_run or entry["status"] == "duplicate":
                        continue
                    action = row.get("action") or "import"
                    if row.get("remember") and row.get("counterparty"):
                        self.save_rule({
                            "pattern": row.get("rule_pattern") or row["counterparty"], "item_id": row.get("item_id"),
                            "category_id": row.get("category_id"), "person_id": row.get("person_id"),
                            "tax": row.get("tax"), "action": "skip" if action == "skip" else "assign",
                        })
                    if action == "transfer":
                        self._import_transfer(row, key, index)
                        touched.add(int(row["item_id"]))
                        counts["transfers"] += 1
                        entry["result"] = "transfer"
                    elif action == "skip":
                        c.execute(
                            "INSERT INTO import_keys(key, first_seen, tx_id, status) VALUES (?, ?, NULL, 'skipped')",
                            (key, _now()),
                        )
                        counts["skipped"] += 1
                        entry["result"] = "skipped"
                    elif action == "link":
                        link_id = self._ref("transactions", row.get("link_id"), "Vorhandene Buchung")
                        if link_id is None:
                            raise ValidationError(f"Zeile {index + 1}: link_id fehlt")
                        c.execute(
                            "UPDATE transactions SET import_key=COALESCE(import_key, ?), "
                            "counterparty=CASE WHEN counterparty='' THEN ? ELSE counterparty END, "
                            "account_id=COALESCE(account_id, ?) WHERE id=?",
                            (key, str(row.get("counterparty") or "")[:200], row.get("account_id"), link_id),
                        )
                        c.execute(
                            "INSERT INTO import_keys(key, first_seen, tx_id, status) VALUES (?, ?, ?, 'linked')",
                            (key, _now(), link_id),
                        )
                        counts["linked"] += 1
                        entry["result"] = "linked"
                    elif entry["status"] == "new" or row.get("force"):
                        if (row["type"] == TYPE_INCOME and row.get("category_id") and not row.get("item_id")
                                and not c.execute("SELECT 1 FROM categories WHERE id=? AND excluded>=1",
                                                  (row["category_id"],)).fetchone()):
                            # Einnahme in einem Ausgaben-Bereich = Gutschrift (Erstattung, Rückgabe)
                            row = {**row, "type": TYPE_EXPENSE, "amount": -abs(row["amount"])}
                        tx_id = self.save_transaction(
                            {**row, "id": None, "source": "import", "import_key": key,
                             "counterparty": row.get("counterparty") or "",
                             "note": str(row.get("note") or "")[:300], "tax": row.get("tax")},
                            user=user,
                        )
                        c.execute(
                            "INSERT INTO import_keys(key, first_seen, tx_id, status) VALUES (?, ?, ?, 'imported')",
                            (key, _now(), tx_id),
                        )
                        counts["imported"] += 1
                        entry["result"] = "imported"
                        entry["id"] = tx_id
                    else:
                        entry["result"] = "held"  # ähnlich: wartet auf Entscheidung
                for item_id in touched:
                    self._sync_transfer_overrides(item_id)
            except Exception:
                c.rollback()
                raise
            finally:
                self._batch = False
            c.commit()
            return {"dry_run": dry_run, "counts": counts, "rows": report}

    def _import_transfer(self, row: dict, key: str, index: int) -> None:
        """Eine Kontozeile als Ist-Wert eines Umbuchungs-Postens merken (innerhalb von import_transactions)."""
        c = self._c
        item_id = self._ref("items", row.get("item_id"), f"Zeile {index + 1}: Posten")
        item = c.execute(
            "SELECT type, account_id, target_account_id FROM items WHERE id=?", (item_id,)
        ).fetchone() if item_id is not None else None
        if item is None or item["type"] != TYPE_TRANSFER:
            raise ValidationError(f"Zeile {index + 1}: Umbuchungs-Posten erwartet")
        account_id = row.get("account_id")
        if account_id is not None and account_id not in (item["account_id"], item["target_account_id"]):
            raise ValidationError(f"Zeile {index + 1}: Umbuchung betrifft dieses Konto nicht")
        c.execute(
            "INSERT INTO import_transfers(key, item_id, month, date, amount, account_id, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (key, item_id, row["date"][:7], row["date"], abs(row["amount"]), account_id, _now()),
        )
        c.execute(
            "INSERT INTO import_keys(key, first_seen, tx_id, status) VALUES (?, ?, NULL, 'transfer')",
            (key, _now()),
        )

    def _sync_transfer_overrides(self, item_id: int) -> None:
        """Monatswerte eines Umbuchungs-Postens aus den importierten Zeilen.

        Je Monat zählt nur eine Seite: das abgebende Konto, wenn von dort Zeilen importiert sind,
        sonst das empfangende. So wird eine Umbuchung nicht doppelt gezählt, wenn beide Kontoauszüge
        importiert werden.
        """
        c = self._c
        item = c.execute("SELECT account_id, target_account_id FROM items WHERE id=?", (item_id,)).fetchone()
        sums: dict[str, dict[Any, int]] = {}
        for r in c.execute(
            "SELECT month, account_id, SUM(amount) AS total FROM import_transfers WHERE item_id=? "
            "GROUP BY month, account_id", (item_id,)
        ):
            sums.setdefault(r["month"], {})[r["account_id"]] = r["total"]
        for month, by_acc in sums.items():
            if item["account_id"] in by_acc:
                total = by_acc[item["account_id"]]
            elif item["target_account_id"] in by_acc:
                total = by_acc[item["target_account_id"]]
            else:
                total = sum(by_acc.values())
            c.execute(
                "INSERT INTO item_overrides(item_id, month, amount, note) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(item_id, month) DO UPDATE SET amount=excluded.amount, note=excluded.note",
                (item_id, month, total, TRANSFER_NOTE),
            )

    def import_transfers(self) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._c.execute("SELECT * FROM import_transfers ORDER BY date, key")]

    # ---------------------------------------------------------- import/export
    # ------------------------------------------------- Kontostand zum Stichtag
    def balances(self) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._c.execute("SELECT * FROM account_balances ORDER BY account_id, date")]

    def save_balance(self, data: dict) -> int:
        """Kontostand am Ende des Stichtags (Cent, negativ = im Minus). Gleicher Tag und Konto wird ersetzt."""
        day = _date(data.get("date"), "Stichtag")
        raw = data.get("amount")
        if isinstance(raw, bool) or not isinstance(raw, int):
            raise ValidationError("Kontostand: Betrag in Cent erwartet")
        note = _str(data.get("note"), "Notiz", required=False, max_len=200)
        with self._lock:
            account_id = self._ref("accounts", data.get("account_id"), "Konto")
            if account_id is None:
                raise ValidationError("Kontostand: Konto wählen")
            self._c.execute(
                "INSERT INTO account_balances(account_id, date, amount, note, created_at) VALUES (?, ?, ?, ?, ?) "
                "ON CONFLICT(account_id, date) DO UPDATE SET amount=excluded.amount, note=excluded.note",
                (account_id, day, raw, note, _now()),
            )
            bid = self._c.execute("SELECT id FROM account_balances WHERE account_id=? AND date=?", (account_id, day)).fetchone()[0]
            self._commit()
            return int(bid)

    def delete_balance(self, balance_id: int) -> None:
        with self._lock:
            self._c.execute("DELETE FROM account_balances WHERE id=?", (balance_id,))
            self._commit()

    # ------------------------------------------------- Vorschläge ausblenden
    def dismissed(self, kind: str | None = None) -> list[dict]:
        with self._lock:
            sql = "SELECT * FROM dismissed" + (" WHERE kind=?" if kind else "") + " ORDER BY key"
            return [dict(r) for r in self._c.execute(sql, (kind,) if kind else ())]

    def dismiss(self, key: Any, kind: str, undo: bool = False) -> None:
        key = _str(key, "Schlüssel", max_len=300)
        with self._lock:
            if undo:
                self._c.execute("DELETE FROM dismissed WHERE key=?", (key,))
            else:
                self._c.execute("INSERT OR IGNORE INTO dismissed(key, kind, created_at) VALUES (?, ?, ?)", (key, kind, _now()))
            self._commit()

    def assign_transactions(self, tx_ids: list, item_id: Any) -> int:
        """Buchungen einem Posten zuordnen (wiederkehrende Zahlung als Posten übernommen)."""
        if not isinstance(tx_ids, list) or not tx_ids:
            raise ValidationError("tx_ids: Liste erwartet")
        with self._lock:
            item_id = self._ref("items", item_id, "Posten")
            item = self._c.execute("SELECT type, category_id, person_id FROM items WHERE id=?", (item_id,)).fetchone()
            if item["type"] == TYPE_TRANSFER:
                raise ValidationError("Umbuchungs-Posten bekommen keine Buchungen")
            count = 0
            for tx_id in tx_ids:
                cur = self._c.execute(
                    "UPDATE transactions SET item_id=?, category_id=?, person_id=COALESCE(?, person_id) "
                    "WHERE id=? AND type=? AND id NOT IN (SELECT tx_id FROM transaction_splits)",
                    (item_id, item["category_id"], item["person_id"], int(tx_id), item["type"]),
                )
                count += cur.rowcount
            self._commit()
            return count

    # ------------------------------------------------------- Paperless-ngx
    def document_links(self) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._c.execute("SELECT * FROM document_links ORDER BY tx_id, document_id")]

    def link_document(self, document_id: int, title: Any, tx_ids: list[int]) -> int:
        """Ein Dokument an Buchungen hängen; vorhandene Verknüpfungen bleiben."""
        with self._lock:
            before = self._c.total_changes
            self._c.executemany(
                "INSERT OR IGNORE INTO document_links(tx_id, document_id, title, created_at) VALUES (?, ?, ?, ?)",
                [(tx_id, document_id, str(title or "")[:200], _now()) for tx_id in tx_ids],
            )
            self._commit()
            return self._c.total_changes - before

    # ---------------------------------------------------------- Amazon
    def amazon_links(self) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._c.execute("SELECT * FROM amazon_links ORDER BY key")]

    def apply_amazon(self, links: list, user: str | None = None) -> dict:
        """Amazon-Lieferungen an vorhandene Buchungen hängen: Artikel in die Notiz, wahlweise Zuordnung.
        Legt nie eine Buchung an; jede Lieferung (key) und jede Buchung nur einmal."""
        if not isinstance(links, list):
            raise ValidationError("links: Liste erwartet")
        done = 0
        with self._lock:
            c = self._c
            c.execute("BEGIN")
            self._batch = True
            try:
                for i, link in enumerate(links):
                    key = _str(link.get("key"), f"Lieferung {i + 1}", max_len=200)
                    tx_id = self._ref("transactions", link.get("tx_id"), "Buchung")
                    if tx_id is None:
                        raise ValidationError(f"Lieferung {i + 1}: Buchung fehlt")
                    if c.execute("SELECT 1 FROM amazon_links WHERE key=? OR tx_id=?", (key, tx_id)).fetchone():
                        continue
                    note = _str(link.get("note"), "Notiz", required=False, max_len=300)
                    c.execute("UPDATE transactions SET note=? WHERE id=?", (note, tx_id))
                    item_id = self._ref("items", link.get("item_id"), "Posten")
                    category_id = self._ref("categories", link.get("category_id"), "Bereich")
                    if c.execute("SELECT 1 FROM transaction_splits WHERE tx_id=?", (tx_id,)).fetchone():
                        pass  # von Hand aufgeteilt: nur die Notiz
                    elif item_id is not None:
                        row = c.execute("SELECT category_id FROM items WHERE id=?", (item_id,)).fetchone()
                        c.execute("UPDATE transactions SET item_id=?, category_id=? WHERE id=?",
                                  (item_id, row["category_id"], tx_id))
                    elif category_id is not None:
                        c.execute("UPDATE transactions SET item_id=NULL, category_id=? WHERE id=?", (category_id, tx_id))
                    c.execute(
                        "INSERT INTO amazon_links(key, order_id, tx_id, created_at) VALUES (?, ?, ?, ?)",
                        (key, _str(link.get("order_id"), "Bestellnummer", max_len=40), tx_id, _now()),
                    )
                    done += 1
            except Exception:
                c.rollback()
                raise
            finally:
                self._batch = False
            c.commit()
        return {"linked": done}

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
            "import_keys": self._import_keys(),
            "import_rules": self.rules(),
            "import_transfers": self.import_transfers(),
            "dismissed": self.dismissed(),
            "amazon_links": self.amazon_links(),
            "document_links": self.document_links(),
            "account_balances": self.balances(),
        }

    def _import_keys(self) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._c.execute("SELECT * FROM import_keys ORDER BY key")]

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
                    "account_balances", "document_links", "amazon_links", "dismissed", "import_transfers", "import_rules", "import_keys", "transactions", "item_overrides", "item_amounts", "items",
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
                        {**acc, "id": None, "parent_id": None, "person_id": maps["person"].get(acc.get("person_id"))}
                    )
                for acc in payload.get("accounts", []):
                    if acc.get("parent_id") in maps["account"]:
                        c.execute("UPDATE accounts SET parent_id=? WHERE id=?",
                                  (maps["account"][acc["parent_id"]], maps["account"][acc["id"]]))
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
                tx_map: dict[Any, int] = {}
                for tx in payload.get("transactions", []):
                    tx_map[tx.get("id")] = self.save_transaction(
                        {
                            **tx,
                            "id": None,
                            "category_id": maps["cat"].get(tx.get("category_id")),
                            "item_id": maps["item"].get(tx.get("item_id")),
                            "person_id": maps["person"].get(tx.get("person_id")),
                            "account_id": maps["account"].get(tx.get("account_id")),
                            "source": "import",
                            "splits": [
                                {**p, "category_id": maps["cat"].get(p.get("category_id")),
                                 "item_id": maps["item"].get(p.get("item_id")),
                                 "person_id": maps["person"].get(p.get("person_id"))}
                                for p in tx.get("splits") or []
                            ],
                        },
                        user=tx.get("created_by") or user,
                    )
                    count_tx += 1
                for r in payload.get("import_rules", []):
                    self.save_rule({
                        **r, "item_id": maps["item"].get(r.get("item_id")),
                        "category_id": maps["cat"].get(r.get("category_id")),
                        "person_id": maps["person"].get(r.get("person_id")),
                    })
                for k in payload.get("import_keys", []):
                    c.execute(
                        "INSERT OR IGNORE INTO import_keys(key, first_seen, tx_id, status) VALUES (?, ?, ?, ?)",
                        (str(k["key"]), k.get("first_seen") or _now(), tx_map.get(k.get("tx_id")),
                         k.get("status") or "imported"),
                    )
                for b in payload.get("account_balances", []):
                    acc = maps["account"].get(b.get("account_id"))
                    if acc is not None:
                        c.execute("INSERT OR IGNORE INTO account_balances(account_id, date, amount, note, created_at) "
                                  "VALUES (?, ?, ?, ?, ?)", (acc, b["date"], int(b["amount"]), b.get("note") or "",
                                                             b.get("created_at") or _now()))
                for d in payload.get("dismissed", []):
                    c.execute("INSERT OR IGNORE INTO dismissed(key, kind, created_at) VALUES (?, ?, ?)",
                              (str(d["key"]), str(d.get("kind") or ""), d.get("created_at") or _now()))
                for a in payload.get("amazon_links", []):
                    if tx_map.get(a.get("tx_id")) is None:
                        continue
                    c.execute("INSERT OR IGNORE INTO amazon_links(key, order_id, tx_id, created_at) VALUES (?, ?, ?, ?)",
                              (str(a["key"]), str(a.get("order_id") or ""), tx_map[a["tx_id"]], a.get("created_at") or _now()))
                for d in payload.get("document_links", []):
                    if tx_map.get(d.get("tx_id")) is None:
                        continue
                    c.execute("INSERT OR IGNORE INTO document_links(tx_id, document_id, title, created_at) VALUES (?, ?, ?, ?)",
                              (tx_map[d["tx_id"]], int(d["document_id"]), str(d.get("title") or ""), d.get("created_at") or _now()))
                for t in payload.get("import_transfers", []):
                    item_id = maps["item"].get(t.get("item_id"))
                    if item_id is None:
                        continue
                    c.execute(
                        "INSERT OR IGNORE INTO import_transfers(key, item_id, month, date, amount, account_id, "
                        "created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (str(t["key"]), item_id, t["month"], t["date"], int(t["amount"]),
                         maps["account"].get(t.get("account_id")), t.get("created_at") or _now()),
                    )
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


def _brief(tx: dict) -> dict:
    """Kurzform einer vorhandenen Buchung für die Import-Übersicht."""
    return {
        "id": tx["id"], "date": tx["date"], "amount": tx["amount"], "note": tx["note"],
        "counterparty": tx.get("counterparty") or "", "source": tx["source"],
        "item_id": tx["item_id"], "item_name": tx.get("item_name"),
        "item_archived": tx.get("item_active") == 0, "account_id": tx["account_id"],
    }
