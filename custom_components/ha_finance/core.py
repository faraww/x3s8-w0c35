"""Befehlsschicht zwischen Panel/Services und Speicher.

Ohne Home-Assistant-Abhängigkeit, damit sie auch im Entwicklungsserver und in
Tests läuft. Alle Methoden sind blockierend (Home Assistant ruft sie im
Executor auf).
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable

from . import amazon, analysis, balances, matching, recurring
from .merchant import merchant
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
            "quick_undo": _Command(self._quick_undo, ACCESS_QUICK, writes=True),
            "data": _Command(self._data),
            "analysis": _Command(self._analysis),
            "forecast": _Command(self._forecast),
            "transactions": _Command(self._transactions),
            "transaction": _Command(self._transaction),
            "search": _Command(self._search),
            "item_transactions": _Command(self._item_transactions),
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
            "set_tax": _Command(self._set_tax, writes=True),
            "tax_review": _Command(self._tax_review),
            "tax_export": _Command(self._tax_export),
            "import_transactions": _Command(self._import_transactions, writes=True),
            "patch_item": _Command(self._patch_item, writes=True),
            "bulk_assign": _Command(self._bulk_assign, writes=True),
            "batch": _Command(self._batch, writes=True),
            "import_runs": _Command(self._import_runs),
            "import_lines": _Command(self._import_lines, writes=True),
            "rules": _Command(self._rules),
            "save_rule": _Command(self._save_rule, writes=True),
            "delete_rule": _Command(self._delete_rule, writes=True),
            "balances": _Command(self._balances),
            "save_balance": _Command(self._save_balance, writes=True),
            "delete_balance": _Command(self._delete_balance, writes=True),
            "balance_moves": _Command(self._balance_moves),
            "recurring": _Command(self._recurring),
            "recurring_adopt": _Command(self._recurring_adopt, writes=True),
            "dismiss": _Command(self._dismiss, writes=True),
            "amazon_match": _Command(self._amazon_match),
            "amazon_apply": _Command(self._amazon_apply, writes=True),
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
        """Everything the quick entry needs, without any amounts."""
        snap = self.storage.snapshot(with_transactions=False)
        since = (self.today() - timedelta(days=USAGE_DAYS)).isoformat()
        item_uses, cat_uses = self.storage.usage_since(since)
        cats = {c["id"]: c for c in snap["categories"]}
        cat_sort = {c["id"]: i for i, c in enumerate(snap["categories"])}

        default_person = next(
            (p["id"] for p in snap["persons"] if p.get("ha_user_id") and p["ha_user_id"] == caller.user_id),
            None,
        )
        month = analysis.month_key(self.today().year, self.today().month)
        estimate: dict[str, float] = {}
        tiles = []
        for key, variants in group_variable_items(snap["items"]).items():
            first = variants[0]
            cat = cats.get(first["category_id"]) or {}
            # Startreihenfolge ohne Nutzung: größte geschätzte Monatssumme zuerst
            estimate[key] = sum(analysis.monthly_equivalent(v, month) for v in variants)
            tiles.append({
                "key": key,
                "label": display_name(first["name"]),
                "category_id": first["category_id"],
                "color": cat.get("color"),
                "icon": cat.get("icon"),
                "uses": sum(item_uses.get(v["id"], 0) for v in variants),
                "variants": [
                    {"item_id": v["id"], "person_id": v["person_id"], "account_id": v["account_id"],
                     "category_id": v["category_id"]}
                    for v in variants
                ],
            })
        tiles.sort(key=lambda t: (-t["uses"], -estimate[t["key"]], t["label"].casefold()))
        categories = [
            {"id": c["id"], "name": c["name"], "color": c["color"], "icon": c["icon"], "uses": cat_uses.get(c["id"], 0)}
            for c in snap["categories"]
        ]
        categories.sort(key=lambda c: (-c["uses"], cat_sort[c["id"]]))
        return {
            "tiles": tiles,
            "categories": categories,
            "persons": [{"id": p["id"], "name": p["name"]} for p in snap["persons"]],
            "accounts": [
                {"id": a["id"], "name": a["name"], "kind": a["kind"], "person_id": a["person_id"]}
                for a in snap["accounts"]
            ],
            "default_person_id": default_person,
        }

    def _quick_add(self, data: dict, caller: Caller) -> dict:
        payload = {k: data.get(k) for k in ("date", "amount", "category_id", "item_id", "person_id", "account_id", "note")}
        payload["type"] = analysis.TYPE_EXPENSE
        payload["date"] = payload["date"] or self.today().isoformat()
        tx_id = self.storage.save_transaction(payload, user=caller.name)
        return {"id": tx_id}

    def _quick_undo(self, data: dict, caller: Caller) -> dict:
        """Delete a just-created entry of the same user (few minutes window)."""
        tx = self.storage.transaction(_id(data))
        if tx is None:
            raise ValidationError("Eintrag nicht gefunden")
        created = datetime.fromisoformat(tx["created_at"])
        age = (datetime.now(timezone.utc) - created).total_seconds()
        if tx.get("created_by") != caller.name or age > UNDO_SECONDS:
            raise ValidationError("Rückgängig ist nicht mehr möglich")
        self.storage.delete_transaction(tx["id"])
        return {}

    # ---------------------------------------------------------- reading
    def _data(self, data: dict, caller: Caller) -> dict:
        return self.storage.snapshot(with_transactions=False)

    def _forecast(self, data: dict, caller: Caller) -> dict:
        mode = data.get("mode") or analysis.MODE_SPREAD
        if mode not in (analysis.MODE_DUE, analysis.MODE_SPREAD):
            raise ValidationError("Modus: due oder spread")
        months = int(data.get("months") or 3)
        return analysis.forecast(
            _hide(self._parts_snapshot(), data), self.today(), months=max(1, min(months, 12)), mode=mode,
            person=data.get("person"), account=data.get("account"),
        )

    def _analysis(self, data: dict, caller: Caller) -> dict:
        today = self.today()
        year = int(data.get("year") or today.year)
        mode = data.get("mode") or analysis.MODE_DUE
        if mode not in (analysis.MODE_DUE, analysis.MODE_SPREAD):
            raise ValidationError("Modus: due oder spread")
        person = data.get("person")
        account = data.get("account")
        basis = data.get("basis") or analysis.BASIS_PLAN
        if basis not in (analysis.BASIS_PLAN, analysis.BASIS_ACTUAL):
            raise ValidationError("Basis: plan oder actual")
        snap = _hide(self._parts_snapshot(), data)
        return analysis.analyse(snap, year, mode, today, person=person, account=account, basis=basis)

    def _search(self, data: dict, caller: Caller) -> list[dict]:
        return self.storage.search_transactions(data.get("q"))

    def _item_transactions(self, data: dict, caller: Caller) -> dict:
        return self.storage.item_transactions(_id(data, "item_id"), data.get("year"))

    def _transactions(self, data: dict, caller: Caller) -> list[dict]:
        year = int(data.get("year") or self.today().year)
        month = data.get("month")
        rows = self.storage.transactions(year, int(month) if month else None)
        if data.get("parts"):
            # für Aufschlüsselungen: aufgeteilte Buchungen als einzelne Teile, dazu der erkannte Händler
            rows = [
                {**t, "merchant": merchant(t.get("counterparty"), t.get("note"))["name"]}
                for t in rows
            ]
            rows = analysis.expand_splits(rows)
        return rows

    def _transaction(self, data: dict, caller: Caller) -> dict:
        tx = self.storage.transaction(_id(data))
        if tx is None:
            raise ValidationError("Buchung nicht gefunden")
        return tx

    def _parts_snapshot(self) -> dict:
        """Datenstand für Auswertungen: aufgeteilte Buchungen zählen mit ihren Teilen."""
        snap = self.storage.snapshot()
        return {**snap, "transactions": analysis.expand_splits(snap["transactions"])}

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

    def _set_tax(self, data: dict, caller: Caller) -> dict:
        return {"count": self.storage.set_tax(data.get("kind"), data.get("ids"), data.get("tax"))}

    def _tax_review(self, data: dict, caller: Caller) -> dict:
        year = int(data.get("year") or self.today().year)
        return analysis.tax_review(self._parts_snapshot(), year, self.today())

    def _tax_export(self, data: dict, caller: Caller) -> dict:
        year = int(data.get("year") or self.today().year)
        return analysis.tax_export(self._parts_snapshot(), year, self.today())

    def _import_transactions(self, data: dict, caller: Caller) -> dict:
        """Kontobuchungen mit Dubletten-Prüfung; ohne dry_run=false wird nichts geschrieben."""
        dry_run = data.get("dry_run") is not False
        document_id = data.get("document_id")
        if document_id is not None and (isinstance(document_id, bool) or not isinstance(document_id, int) or document_id < 1):
            raise ValidationError("document_id: Zahl erwartet")
        result = self.storage.import_transactions(data.get("rows"), dry_run=dry_run, user=caller.name)
        if not dry_run and data.get("account_id") is not None:
            self.storage.log_import(
                data.get("account_id"), data.get("file_name"), data.get("rows") or [], result["counts"], caller.name
            )
        if not dry_run and document_id is not None:
            # Kontoauszug aus Paperless: an neue, verknüpfte und schon vorhandene Buchungen hängen
            tx_ids = []
            for entry, row in zip(result["rows"], data["rows"], strict=True):
                if entry["status"] == "duplicate":
                    tx_ids.append((entry["existing"] or {}).get("id"))
                elif entry.get("result") == "linked":
                    tx_ids.append(int(row["link_id"]))
                else:
                    tx_ids.append(entry.get("id"))
            self.storage.link_document(document_id, data.get("document_title"), [t for t in tx_ids if t is not None])
        if dry_run:
            rows = data.get("rows") or []
            proposals = matching.suggest(rows, self.storage.snapshot(), self.storage.rules())
            for entry, proposal in zip(result["rows"], proposals, strict=True):
                entry["suggestion"] = proposal
        return result

    def _patch_item(self, data: dict, caller: Caller) -> dict:
        self.storage.patch_item(_id(data), data.get("fields") or {})
        return {}

    def _bulk_assign(self, data: dict, caller: Caller) -> dict:
        return {"count": self.storage.bulk_assign(data.get("match"), data.get("target"))}

    def _batch(self, data: dict, caller: Caller) -> dict:
        """Mehrere schreibende Befehle nacheinander; "$n" steht für die ID aus Schritt n (ab 0)."""
        allowed = {"save_item", "patch_item", "set_amount", "bulk_assign", "set_tax", "save_rule", "save_category", "save_transaction"}
        ops = data.get("ops")
        if not isinstance(ops, list):
            raise ValidationError("ops: Liste erwartet")
        results: list[Any] = []

        def resolve(value: Any) -> Any:
            if isinstance(value, str) and re.fullmatch(r"\$\d+", value):
                return results[int(value[1:])]["id"]
            if isinstance(value, dict):
                return {k: resolve(v) for k, v in value.items()}
            if isinstance(value, list):
                return [resolve(v) for v in value]
            return value

        for number, op in enumerate(ops):
            name = op.get("cmd") if isinstance(op, dict) else None
            if name not in allowed:
                raise ValidationError(f"Schritt {number}: Befehl nicht erlaubt")
            try:
                results.append(self._commands[name].func(resolve(op.get("data") or {}), caller))
            except ValidationError as err:
                raise ValidationError(f"Schritt {number} ({name}): {err}; Schritte davor sind ausgeführt") from err
        return {"results": results}

    def _import_runs(self, data: dict, caller: Caller) -> list[dict]:
        return self.storage.import_runs()

    def _import_lines(self, data: dict, caller: Caller) -> dict:
        """Sammel-Import als Text, eine Buchung je Zeile: Datum|Cent mit Vorzeichen|Gegenpartei|Zweck|Ziel|Steuer.

        Ziel: i<Posten-ID>, c<Bereich-ID>, s = überspringen. Die Prüfsumme (sha1 des Texts) muss
        stimmen, sonst wird nichts geschrieben. Zeilen eines Tages gehören in denselben Aufruf.
        """
        text = data.get("lines")
        if not isinstance(text, str):
            raise ValidationError("lines: Text erwartet")
        digest = hashlib.sha1(text.encode("utf-8")).hexdigest()
        if digest != data.get("sha1"):
            raise ValidationError(f"Prüfsumme stimmt nicht (erhalten {digest})")
        item_types = {i["id"]: i["type"] for i in self.storage.snapshot(with_transactions=False)["items"]}
        rows = []
        for number, line in enumerate(text.split("\n"), 1):
            parts = line.split("|")
            if len(parts) != 6:
                raise ValidationError(f"Zeile {number}: 6 Felder erwartet")
            day, cents, counterparty, note, target, tax = parts
            try:
                amount = int(cents)
            except ValueError as err:
                raise ValidationError(f"Zeile {number}: Betrag") from err
            row: dict[str, Any] = {
                "date": day, "amount": abs(amount),
                "type": analysis.TYPE_EXPENSE if amount < 0 else analysis.TYPE_INCOME,
                "account_id": data.get("account_id"), "counterparty": counterparty, "note": note,
                "force": True, "tax": {"1": 1, "0": 0}.get(tax),
            }
            if target == "s":
                row["action"] = "skip"
            elif target[:1] == "i":
                row["item_id"] = int(target[1:])
                if amount > 0 and item_types.get(row["item_id"]) == analysis.TYPE_EXPENSE:
                    # Gutschrift auf einen Ausgaben-Posten (z. B. Erstattung): mindert die Ausgabe
                    row["type"] = analysis.TYPE_EXPENSE
                    row["amount"] = -amount
            elif target[:1] == "c":
                row["category_id"] = int(target[1:])
            rows.append(row)
        result = self.storage.import_transactions(rows, dry_run=False, user=caller.name)
        self.storage.log_import(data.get("account_id"), data.get("file_name"), rows, result["counts"], caller.name)
        return {"counts": result["counts"], "rows": len(rows)}

    def _balances(self, data: dict, caller: Caller) -> dict:
        """Eingetragene Kontostände und Abgleich je Konto (Abweichung zwischen zwei Ständen, errechneter Stand heute)."""
        stored = self.storage.balances()
        return {
            "balances": stored,
            "accounts": balances.reconcile(self.storage.snapshot(), stored, self.today(), self.storage.import_transfers()),
        }

    def _save_balance(self, data: dict, caller: Caller) -> dict:
        return {"id": self.storage.save_balance(data)}

    def _delete_balance(self, data: dict, caller: Caller) -> dict:
        self.storage.delete_balance(_id(data))
        return {}

    def _balance_moves(self, data: dict, caller: Caller) -> list[dict]:
        """Bewegungen eines Kontos im Zeitraum (start ausgeschlossen, end eingeschlossen), zum Nachsehen."""
        start = str(data.get("start") or "")
        end = str(data.get("end") or "")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", start) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", end):
            raise ValidationError("start und end: Datum JJJJ-MM-TT")
        return balances.movements(self.storage.snapshot(), _id(data, "account_id"), start, end, self.today(),
                                  self.storage.import_transfers())

    def _recurring(self, data: dict, caller: Caller) -> dict:
        """Wiederkehrende Zahlungen ohne festen Posten (Abos, Verträge) als Vorschläge."""
        dismissed = {d["key"] for d in self.storage.dismissed("recurring")}
        found = recurring.detect(self.storage.snapshot(), self.today(), dismissed)
        return {"suggestions": found, "dismissed": len(dismissed)}

    def _recurring_adopt(self, data: dict, caller: Caller) -> dict:
        """Vorschlag übernehmen: neuen Posten anlegen (item) oder vorhandenen (item_id) und die Buchungen zuordnen."""
        item_id = data.get("item_id")
        if item_id is None:
            item = data.get("item")
            if not isinstance(item, dict):
                raise ValidationError("item oder item_id angeben")
            item_id = self.storage.save_item({**item, "id": None})
        count = self.storage.assign_transactions(data.get("tx_ids") or [], item_id)
        return {"id": item_id, "count": count}

    def _dismiss(self, data: dict, caller: Caller) -> dict:
        kind = data.get("kind") or "recurring"
        if kind not in ("recurring",):
            raise ValidationError("kind: recurring")
        self.storage.dismiss(data.get("key"), kind, undo=bool(data.get("undo")))
        return {}

    def _amazon_match(self, data: dict, caller: Caller) -> dict:
        """Amazon-Lieferungen (im Browser aus dem Bestellverlauf gelesen) vorhandenen Buchungen zuordnen."""
        try:
            shipments = amazon.validate(data.get("shipments"))
        except ValueError as err:
            raise ValidationError(str(err)) from err
        return amazon.match(shipments, self.storage.snapshot(), self.storage.amazon_links())

    def _amazon_apply(self, data: dict, caller: Caller) -> dict:
        return self.storage.apply_amazon(data.get("links"), user=caller.name)

    def _rules(self, data: dict, caller: Caller) -> list[dict]:
        return self.storage.rules()

    def _save_rule(self, data: dict, caller: Caller) -> dict:
        return {"id": self.storage.save_rule(data)}

    def _delete_rule(self, data: dict, caller: Caller) -> dict:
        self.storage.delete_rule(_id(data))
        return {}

    def _seed_defaults(self, data: dict, caller: Caller) -> dict:
        if not self.storage.is_empty():
            raise ValidationError("Es gibt bereits Daten")
        for sort, (name, color, icon) in enumerate(DEFAULT_CATEGORIES):
            self.storage.save_category({"name": name, "color": color, "icon": icon, "sort": sort})
        return {}

    # ------------------------------------------------------------ service
    def add_transaction_by_name(
        self, data: dict, user: str | None, user_id: str | None = None
    ) -> dict:
        """Service ha_finance.ausgabe_erfassen (auch für Assist).

        Es reicht Betrag + Posten ("Aldi", "Tanken") oder Betrag + Bereich.
        Groß-/Kleinschreibung und Zusätze wie "(ca.)" spielen keine Rolle.
        Die Person kommt aus dem Aufruf, sonst aus dem zugeordneten HA-Benutzer.
        """
        snap = self.storage.snapshot(with_transactions=False)

        def find(rows: list[dict], name: Any, label: str) -> dict | None:
            if name in (None, ""):
                return None
            wanted = normalize_name(str(name))
            for row in rows:
                if normalize_name(row["name"]) == wanted:
                    return row
            raise ValidationError(f"{label} „{name}“ nicht gefunden")

        person = find(snap["persons"], data.get("person"), "Person")
        if person is None and user_id:
            person = next((p for p in snap["persons"] if p.get("ha_user_id") == user_id), None)
        person_id = person["id"] if person else None
        account = find(snap["accounts"], data.get("konto"), "Konto")

        item = None
        category = None
        posten = data.get("posten")
        if posten:
            groups = group_variable_items(snap["items"])
            variants = groups.get(normalize_name(str(posten)))
            if variants:
                item = choose_variant(variants, person_id)
            elif not data.get("bereich"):
                # Posten unbekannt: vielleicht wurde ein Bereich genannt
                category = find(snap["categories"], posten, "Posten oder Bereich")
        if item is None and category is None:
            category = find(snap["categories"], data.get("bereich"), "Bereich")
        if item is None and category is None:
            raise ValidationError("Bitte Posten oder Bereich angeben")

        payload = {
            "date": data.get("datum") or self.today().isoformat(),
            "amount": data["betrag"],
            "type": analysis.TYPE_EXPENSE,
            "category_id": item["category_id"] if item else category["id"],
            "item_id": item["id"] if item else None,
            "person_id": person_id,
            "account_id": account["id"] if account else (
                item["account_id"] if item else default_account(snap["accounts"], person_id)
            ),
            "note": data.get("notiz") or "",
            "source": "service",
        }
        tx_id = self.storage.save_transaction(payload, user=user)
        self.storage.log(user, "service_add_transaction", {"id": tx_id})
        self.notify()
        cat_name = next((c["name"] for c in snap["categories"] if c["id"] == payload["category_id"]), "")
        return {
            "id": tx_id,
            "betrag": data["betrag"] / 100,
            "posten": display_name(item["name"]) if item else None,
            "bereich": cat_name,
            "person": person["name"] if person else "Familie",
        }

    def summary(self) -> dict:
        return analysis.summary(self._parts_snapshot(), self.today())


# Farben: feste Reihenfolge der kategorialen Palette, ab dem 9. Bereich neutral.
PALETTE = [
    "#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647",
    "#00a3bf", "#b5651d", "#9b3fc4", "#6b8e23",
]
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


USAGE_DAYS = 90
UNDO_SECONDS = 180

_PARENS = re.compile(r"\([^)]*\)")
_CA = re.compile(r"(?<![\w])ca\.?(?![\w])", re.IGNORECASE)


def display_name(name: str) -> str:
    """'Kaffee (ca.)' -> 'Kaffee', 'Kino  ca.' -> 'Kino'."""
    text = _CA.sub(" ", _PARENS.sub(" ", name))
    return " ".join(text.split()) or name.strip()


def normalize_name(name: str) -> str:
    """Vergleichsschlüssel: ohne Zusätze, Satzzeichen und Groß-/Kleinschreibung."""
    text = display_name(name).casefold()
    text = re.sub(r"[^\w€+]+", " ", text)
    return " ".join(text.split())


def group_variable_items(items: list[dict]) -> dict[str, list[dict]]:
    """Aktive variable Ausgaben-Posten, gruppiert nach Namen (eine Kachel je Name)."""
    groups: dict[str, list[dict]] = {}
    for item in items:
        if (
            item["active"]
            and item["kind"] == analysis.KIND_VARIABLE
            and item["type"] == analysis.TYPE_EXPENSE
        ):
            groups.setdefault(normalize_name(item["name"]), []).append(item)
    return groups


def choose_variant(variants: list[dict], person_id: Any) -> dict:
    """Variante der Person, sonst die der Familie, sonst die erste."""
    for v in variants:
        if v["person_id"] == person_id and person_id is not None:
            return v
    for v in variants:
        if v["person_id"] is None:
            return v
    return variants[0]


def default_account(accounts: list[dict], person_id: Any) -> int | None:
    """Privatkonto der Person, sonst das erste gemeinsame Konto."""
    if person_id is not None:
        for a in accounts:
            if a.get("person_id") == person_id and a.get("kind") == "private":
                return a["id"]
    for a in accounts:
        if a.get("kind") == "shared":
            return a["id"]
    return None


def _hide(snap: dict, data: dict) -> dict:
    """Ansicht ohne ausgeblendete Bereiche/Posten (nur für diese Auswertung, Daten bleiben)."""
    cats = {c for c in data.get("hide_categories") or [] if isinstance(c, int)}
    items = {i for i in data.get("hide_items") or [] if isinstance(i, int)}
    if not cats and not items:
        return snap
    items |= {i["id"] for i in snap.get("items", []) if i.get("category_id") in cats}
    return {
        **snap,
        "categories": [c for c in snap.get("categories", []) if c["id"] not in cats],
        "items": [i for i in snap.get("items", []) if i["id"] not in items],
        "transactions": [
            t for t in snap.get("transactions", [])
            if t.get("item_id") not in items and not (t.get("item_id") is None and t.get("category_id") in cats)
        ],
    }


def _id(data: dict, key: str = "id") -> int:
    value = data.get(key)
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValidationError(f"{key}: ID erwartet")
    return value


def _log_details(name: str, data: dict) -> dict:
    if name == "import":
        return {"import": True}
    if name == "batch":
        return {"ops": len(data.get("ops") or [])}
    if name == "import_lines":
        return {"account_id": data.get("account_id"), "file_name": data.get("file_name")}
    if name == "import_transactions":
        return {"rows": len(data.get("rows") or []), "dry_run": data.get("dry_run") is not False}
    if name == "amazon_apply":
        return {"links": len(data.get("links") or [])}
    if name == "recurring_adopt":
        return {"item_id": data.get("item_id"), "tx": len(data.get("tx_ids") or [])}
    return {k: v for k, v in data.items() if k not in ("payload", "pin")}
