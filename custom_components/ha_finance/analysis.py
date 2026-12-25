"""Auswertung: Monatswerte der Posten und Jahresanalyse.

Reine Funktionen ohne Home-Assistant-Abhängigkeit. Beträge sind ganze Cent;
Zwischenwerte können Bruchteile von Cent sein (Umlage) und werden erst bei der
Ausgabe gerundet.

Begriffe:
- Posten (item): wiederkehrende Ausgabe, Einnahme oder Umbuchung.
- Buchung (transaction): einzelne Ausgabe oder Einnahme an einem Datum.
- Modus "due": Werte im Monat der Fälligkeit. Modus "spread": auf Monate umgelegt.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from typing import Any, Iterable

MODE_DUE = "due"
MODE_SPREAD = "spread"

TYPE_EXPENSE = "expense"
TYPE_INCOME = "income"
TYPE_TRANSFER = "transfer"

KIND_FIXED = "fixed"
KIND_VARIABLE = "variable"
KIND_CASH = "cash"  # Bargeldabhebung: wird mit bar bezahlten Posten verrechnet
VARIABLE_KINDS = {KIND_VARIABLE, KIND_CASH}
ACCOUNT_CASH = "cash"
BASIS_PLAN = "plan"
BASIS_ACTUAL = "actual"

FAMILY = "family"  # Filterwert für "der Familie zugeordnet" (person_id None)


def expand_splits(transactions: Iterable[dict]) -> list[dict]:
    """Aufgeteilte Buchungen durch ihre Teile ersetzen (gleiche ID, eigener Betrag und Bereich).

    Jeder Teil trägt 'part' (ab 1), 'parts' und den vollen Betrag 'full_amount'; Datum, Konto,
    Gegenpartei und Steuer-Kennzeichen kommen von der Buchung.
    """
    out = []
    for tx in transactions:
        splits = tx.get("splits")
        if not splits:
            out.append(tx)
            continue
        base = {k: v for k, v in tx.items() if k != "splits"}
        for number, p in enumerate(splits, 1):
            out.append({
                **base, "amount": p["amount"], "category_id": p["category_id"], "item_id": p["item_id"],
                "person_id": p["person_id"], "note": p.get("note") or tx.get("note", ""), "part_note": p.get("note") or "",
                "part": number, "parts": len(splits), "full_amount": tx["amount"],
            })
    return out


def cards_of(data: dict, account: Any) -> list:
    """IDs der Kreditkarten, die zu einem Konto gehören."""
    return [a["id"] for a in data.get("accounts", []) if account is not None and a.get("parent_id") == account]


def merge_cards(data: dict) -> dict:
    """Kreditkarten zu ihrem Girokonto schlagen: Kartenumsätze zählen als Ausgaben des Kontos.

    Die Kartenabrechnung (Bereich "Ausgleich eigener Konten") auf dem Girokonto fällt dafür weg, soweit
    erfasste Kartenumsätze sie erklären. Was darüber hinausgeht, bleibt als Abfluss stehen: So zählt
    nichts doppelt, und fehlende Kartenumsätze bleiben sichtbar.
    """
    parent = {a["id"]: a["parent_id"] for a in data.get("accounts", []) if a.get("parent_id") is not None}
    if not parent:
        return data
    mains = set(parent.values())
    internal = internal_categories(data)
    pool: dict[Any, float] = defaultdict(float)  # Kartenumsätze, die noch keine Abrechnung erklären
    order = sorted(
        enumerate(data.get("transactions", [])),
        # am selben Tag erst die Kartenumsätze, dann die Abrechnung
        key=lambda e: (e[1]["date"], e[1].get("account_id") not in parent, e[0]),
    )
    result: list[tuple[int, dict]] = []
    for index, tx in order:
        acc = tx.get("account_id")
        settles = tx.get("category_id") in internal
        incoming = tx.get("type", TYPE_EXPENSE) == TYPE_INCOME
        if acc in parent:
            if settles:
                continue  # Gegenbuchung der Abrechnung auf der Karte
            pool[parent[acc]] += -tx["amount"] if incoming else tx["amount"]
            result.append((index, {**tx, "account_id": parent[acc], "card_id": acc}))
        elif acc in mains and settles and not incoming:
            covered = max(0.0, min(tx["amount"], pool[acc]))
            pool[acc] -= covered
            if tx["amount"] != covered:
                result.append((index, {**tx, "amount": tx["amount"] - covered, "card_rest": True}))
        else:
            result.append((index, tx))

    def item(row: dict) -> dict:
        return {**row, **{
            k: parent[row[k]] for k in ("account_id", "target_account_id") if row.get(k) in parent
        }}

    return {
        **data,
        "items": [item(i) for i in data.get("items", [])],
        "transactions": [tx for _index, tx in sorted(result, key=lambda e: e[0])],
    }


def month_key(year: int, month: int) -> str:
    """Return 'YYYY-MM'."""
    return f"{year:04d}-{month:02d}"


def amount_valid(item: dict, key: str) -> int:
    """Return the amount valid in month *key* (latest valid_from <= key)."""
    best: tuple[str, int] | None = None
    for valid_from, amount in item.get("amounts", []):
        if valid_from <= key and (best is None or valid_from >= best[0]):
            best = (valid_from, amount)
    return best[1] if best else 0


def item_active(item: dict, key: str) -> bool:
    """Return True if the item runs in month *key*."""
    if not item.get("active", True):
        return False
    begin = item.get("begin")
    end = item.get("end")
    if begin and key < begin:
        return False
    if end and key > end:
        return False
    return True


def due_months(item: dict) -> set[int] | None:
    """Return the months (1-12) in which the item is due.

    None means: due month unknown, the amount is spread evenly.
    """
    interval = item.get("interval", 1)
    if interval == 0:
        return set(item.get("months") or [])
    if interval == 1:
        return set(range(1, 13))
    start = item.get("start_month")
    if not start:
        return None
    return {((start - 1 + k * interval) % 12) + 1 for k in range(12 // interval)}


def occurrences_per_year(item: dict) -> int:
    """Return how often the item is due per year."""
    interval = item.get("interval", 1)
    if interval == 0:
        return len(item.get("months") or [])
    return 12 // interval


def due_value(item: dict, year: int, month: int) -> float:
    """Plan value of the item in the month of its due date."""
    key = month_key(year, month)
    if not item_active(item, key):
        return 0.0
    amount = amount_valid(item, key)
    months = due_months(item)
    if months is None:
        return amount * occurrences_per_year(item) / 12
    return float(amount) if month in months else 0.0


def spread_value(item: dict, year: int, month: int) -> float:
    """Plan value of the item spread evenly over the months."""
    key = month_key(year, month)
    if not item_active(item, key):
        return 0.0
    return amount_valid(item, key) * occurrences_per_year(item) / 12


def monthly_equivalent(item: dict, key: str) -> float:
    """Average monthly amount of the item for month *key* (ignores active range)."""
    return amount_valid(item, key) * occurrences_per_year(item) / 12


CARD_REST = "Karte ohne Umsätze"  # Teil der Abrechnung, den kein erfasster Kartenumsatz erklärt
EXCLUDED_INTERNAL = 2  # Bereich = Ausgleich zwischen eigenen Konten (z. B. Kreditkartenabrechnung)


def internal_categories(data: dict) -> set:
    """Bereiche, deren Buchungen Geld nur zwischen eigenen Konten verschieben."""
    return {c["id"] for c in data.get("categories", []) if c.get("excluded") == EXCLUDED_INTERNAL}


def excluded_categories(data: dict) -> set:
    """IDs der Bereiche, die nicht in die Auswertung zählen."""
    return {c["id"] for c in data.get("categories", []) if c.get("excluded")}


FORECAST_MONTHS = 6  # so viele abgeschlossene Monate mit Istwerten fließen ein
FORECAST_PRIOR_WEIGHT = 2  # die Schätzung zählt wie 2 Monate


def _links(tx: dict, item: dict | None) -> bool:
    """Buchung zählt als Istwert des Postens (Ausgabe auf Ausgaben-, Einnahme auf Einnahmen-Posten)."""
    if item is None:
        return False
    item_type = item.get("type", TYPE_EXPENSE)
    return item_type in (TYPE_EXPENSE, TYPE_INCOME) and tx.get("type", TYPE_EXPENSE) == item_type


def collect_actuals(data: dict) -> dict[int, dict[str, float]]:
    """Ist je Posten und Monat aus verknüpften Buchungen (alle Jahre)."""
    item_by_id = {i["id"]: i for i in data.get("items", [])}
    result: dict[int, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for tx in data.get("transactions", []):
        item = item_by_id.get(tx.get("item_id"))
        if _links(tx, item):
            result[item["id"]][tx["date"][:7]] += tx["amount"]
    return {k: dict(v) for k, v in result.items()}


def collect_counts(data: dict) -> dict[int, dict[str, int]]:
    """Anzahl verknüpfter Buchungen je Posten und Monat."""
    item_by_id = {i["id"]: i for i in data.get("items", [])}
    result: dict[int, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    seen: set = set()
    for tx in data.get("transactions", []):
        item = item_by_id.get(tx.get("item_id"))
        if _links(tx, item):
            if tx.get("part"):  # mehrere Teile einer Buchung auf demselben Posten: eine Abbuchung
                if (tx["id"], item["id"]) in seen:
                    continue
                seen.add((tx["id"], item["id"]))
            result[item["id"]][tx["date"][:7]] += 1
    return {k: dict(v) for k, v in result.items()}


def is_linked_actual(tx: dict, item_by_id: dict) -> bool:
    return _links(tx, item_by_id.get(tx.get("item_id")))


def forecast_item(item: dict, actual_months: dict[str, float], today: date) -> dict:
    """Prognose eines variablen Postens für einen Monat.

    Gewichteter Mittelwert aus den letzten abgeschlossenen Monaten mit Istwerten
    und der Schätzung (zählt wie FORECAST_PRIOR_WEIGHT Monate). Ohne Istwerte
    ist die Prognose gleich der Schätzung.
    """
    current = month_key(today.year, today.month)
    keys = sorted(k for k in actual_months if k < current)[-FORECAST_MONTHS:]
    values = [actual_months[k] for k in keys]
    n = len(values)
    # Schätzung, die ab dem nächsten Monat gilt (eine übernommene Prognose wirkt sofort)
    nxt = month_key(today.year + today.month // 12, today.month % 12 + 1)
    estimate = monthly_equivalent(item, nxt)
    forecast = (sum(values) + FORECAST_PRIOR_WEIGHT * estimate) / (n + FORECAST_PRIOR_WEIGHT)
    if item.get("irregular"):
        # einmalig/unregelmäßig: zählt nur, was gebucht ist – keine Hochrechnung
        forecast = 0.0
    low = high = None
    if n >= 3 and not item.get("irregular"):
        mean = sum(values) / n
        std = (sum((v - mean) ** 2 for v in values) / n) ** 0.5
        low, high = max(0.0, forecast - std), forecast + std
    trend = None
    if n >= 6:
        recent, before = sum(values[-3:]) / 3, sum(values[-6:-3]) / 3
        if before > 0:
            change = (recent - before) / before
            trend = "up" if change > 0.1 else "down" if change < -0.1 else "flat"
    return {
        "estimate": estimate,
        "actual_avg": sum(values) / n if n else None,
        "months": n,
        "forecast": forecast,
        "low": low,
        "high": high,
        "trend": trend,
    }


def period_months(item: dict, year: int, month: int) -> list[str]:
    """Monate des Fälligkeitszeitraums, zu dem der Monat gehört (z. B. ganzes Jahr bei jährlich)."""
    interval = item.get("interval", 1)
    if interval in (0, 1):
        return [month_key(year, month)]
    start = (item.get("start_month") or 1) - 1
    absolute = year * 12 + (month - 1)
    first = ((absolute - start) // interval) * interval + start
    return [month_key(a // 12, a % 12 + 1) for a in range(first, first + interval)]


@dataclass
class _Context:
    year: int
    today: date
    mode: str
    actuals: dict[int, dict[str, float]]  # item_id -> {'YYYY-MM': Ist aus Buchungen}
    forecasts: dict[int, float]  # item_id -> Monatsprognose (variable Posten)
    counts: dict[int, dict[str, int]] | None = None  # item_id -> {'YYYY-MM': Anzahl Buchungen}
    basis: str = "plan"  # "plan": Buchungen, sonst Plan/Prognose; "actual": nur Buchungen
    imported: set | None = None  # {(account_id, 'YYYY-MM')}: Monate mit importiertem Kontoauszug

    def __post_init__(self) -> None:
        if self.counts is None:
            self.counts = {}
        if self.imported is None:
            self.imported = set()

    def is_imported(self, account_id: Any, key: str) -> bool:
        """Liegt für das Konto des Postens (ohne Konto: irgendeines) ein Auszug für den Monat vor?"""
        if account_id is None:
            return any(k == key for _a, k in self.imported)
        return (account_id, key) in self.imported


def imported_months(data: dict) -> set:
    """(Konto, Monat) mit mindestens einer importierten Buchung."""
    return {
        (tx.get("card_id", tx.get("account_id")), tx["date"][:7])
        for tx in data.get("transactions", [])
        if tx.get("source") == "import"
    }


def _plan_value(item: dict, month: int, ctx: _Context) -> tuple[float, str]:
    key = month_key(ctx.year, month)
    plan_due = due_value(item, ctx.year, month)
    value = plan_due if ctx.mode == MODE_DUE else spread_value(item, ctx.year, month)
    overrides = item.get("overrides") or {}
    if key in overrides and item_active(item, key):
        override = overrides[key]
        value = override if ctx.mode == MODE_DUE else value + (override - plan_due)
        return value, "override"
    return value, "plan"


def _item_value(item: dict, month: int, ctx: _Context) -> tuple[float, str]:
    """Return (value, source) of an item in a month.

    source: 'plan' (Tabelle/Schätzung), 'override', 'actual' (Ist), 'covered'
    (Zeitraum schon durch eine Ist-Buchung abgedeckt) or 'forecast'.

    Grundsatz: Wo es Istwerte gibt, zählen diese; sonst der Planwert.
    """
    key = month_key(ctx.year, month)
    current = month_key(ctx.today.year, ctx.today.month)
    is_expense = item.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
    acts = ctx.actuals.get(item["id"], {}) if item.get("type", TYPE_EXPENSE) != TYPE_TRANSFER else {}
    actual = acts.get(key)
    if ctx.basis == BASIS_ACTUAL and item.get("type") == TYPE_TRANSFER:
        # Umbuchungen gibt es nur als Plan (der Kontoimport legt sie nicht an): bis zum laufenden Monat zählt der Plan
        if key > current:
            return 0.0, "none"
        return _plan_value(item, month, ctx)
    if ctx.basis == BASIS_ACTUAL:
        # nur tatsächliche Buchungen im Monat der Buchung, kein Plan, keine Prognose
        return (actual, "actual") if actual is not None else (0.0, "none")

    if is_expense and item.get("kind") in VARIABLE_KINDS:
        # variable Posten: Monat für Monat
        forecast = ctx.forecasts.get(item["id"])
        if actual is not None:
            if key < current:
                return actual, "actual"
            # laufender oder künftiger Monat: mindestens die Prognose
            if item_active(item, key) and forecast is not None:
                return max(actual, forecast), "actual"
            return actual, "actual"
        overrides = item.get("overrides") or {}
        if key >= current and forecast is not None and key not in overrides:
            return (forecast if item_active(item, key) else 0.0), "forecast"
        if key < current and key not in overrides and ctx.is_imported(item.get("account_id"), key):
            # abgeschlossener Monat, Kontoauszug liegt vor, keine Buchung: nichts ausgegeben
            return 0.0, "none"
        return _plan_value(item, month, ctx)

    if acts:
        # monatliche Abbuchung um den Monatswechsel verschoben (30.04. -> 04.05.): Ein vergangener
        # Monat ohne Buchung gilt als bezahlt, wenn ein Nachbarmonat zwei Buchungen hat.
        if item.get("interval", 1) == 1 and actual is None and key < current:
            counts = ctx.counts.get(item["id"], {})
            prev = month_key(ctx.year - (month == 1), 12 if month == 1 else month - 1)
            nxt = month_key(ctx.year + (month == 12), 1 if month == 12 else month + 1)
            if counts.get(prev, 0) >= 2 or counts.get(nxt, 0) >= 2:
                return 0.0, "covered"
        # fixe Posten: eine Ist-Buchung deckt den ganzen Fälligkeitszeitraum ab
        period = period_months(item, ctx.year, month)
        in_period = [acts[k] for k in period if k in acts]
        if in_period:
            if ctx.mode == MODE_DUE:
                return (actual, "actual") if actual is not None else (0.0, "covered")
            return sum(in_period) / len(period), "actual"
    return _plan_value(item, month, ctx)


def _matches_person(person_id: Any, person: Any) -> bool:
    if person is None:
        return True
    if person == FAMILY:
        return person_id is None
    return person_id == person


def _matches_account(account_id: Any, account: Any) -> bool:
    return account is None or account_id == account


def _parse_month(date_str: str) -> tuple[int, int]:
    return int(date_str[0:4]), int(date_str[5:7])


def _year_values(
    data: dict,
    year: int,
    mode: str,
    today: date,
    person: Any = None,
    account: Any = None,
    basis: str = BASIS_PLAN,
) -> dict:
    """Compute per-category, per-item and per-account values for one year."""
    excluded = excluded_categories(data)
    items = [i for i in data.get("items", []) if i.get("category_id") not in excluded]
    transactions = data.get("transactions", [])
    item_by_id = {i["id"]: i for i in items}

    singles: list[dict] = []
    outside = {"expenses": 0, "income": 0, "count": 0, "months": [0.0] * 12}
    outside_cats: dict[Any, dict] = {}
    internal = internal_categories(data)
    internal_rows: dict[tuple, dict] = {}
    for tx in transactions:
        y, m = _parse_month(tx["date"])
        if y == year and tx.get("category_id") in internal:
            # Ausgleich zwischen eigenen Konten (Kreditkartenabrechnung): wie eine Umbuchung, nur mit Kontofilter sichtbar
            incoming = tx.get("type") == TYPE_INCOME
            key = (tx.get("category_id"), tx.get("account_id"), incoming)
            cat = next((c for c in data.get("categories", []) if c["id"] == tx.get("category_id")), {})
            row = internal_rows.setdefault(key, {
                "id": f"c{tx.get('category_id')}", "name": cat.get("name", ""), "label": cat.get("name", ""),
                "from": None if incoming else tx.get("account_id"), "to": tx.get("account_id") if incoming else None,
                "months": [0.0] * 12, "total": 0.0,
            })
            if tx.get("card_rest"):
                row["label"] = CARD_REST
            row["months"][m - 1] += tx["amount"]
            row["total"] += tx["amount"]
            continue
        if y == year and tx.get("category_id") in excluded:
            # außerhalb der Auswertung (z. B. Anlagen): nur als Merkposten, mit Personen- und Kontofilter
            if not (_matches_person(tx.get("person_id"), person) and _matches_account(tx.get("account_id"), account)):
                continue
            outside["income" if tx.get("type") == TYPE_INCOME else "expenses"] += tx["amount"]
            if tx.get("type") != TYPE_INCOME:
                outside["months"][m - 1] += tx["amount"]
            cat = outside_cats.setdefault(tx.get("category_id"), {"id": tx.get("category_id"), "months": [0.0] * 12, "income_months": [0.0] * 12})
            cat["income_months" if tx.get("type") == TYPE_INCOME else "months"][m - 1] += tx["amount"]
            outside["count"] += 1
            continue
        if y == year and not is_linked_actual(tx, item_by_id):
            singles.append({**tx, "_month": m})

    actuals = collect_actuals(data)
    forecasts = {
        item["id"]: forecast_item(item, actuals.get(item["id"], {}), today)["forecast"]
        for item in items
        if item.get("kind") in VARIABLE_KINDS and item.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
    }
    ctx = _Context(year=year, today=today, mode=mode, actuals=actuals, forecasts=forecasts,
                   counts=collect_counts(data), basis=basis, imported=imported_months(data))

    expense_items: dict[int, dict] = {}
    income_items: dict[int, dict] = {}
    transfers: list[dict] = []
    account_rows: dict[Any, dict] = defaultdict(
        lambda: {"income": 0.0, "transfers_in": 0.0, "transfers_out": 0.0, "expenses": 0.0}
    )

    # Ist je Posten, Monat und Konto der Buchung: eine Buchung zählt auf dem Konto, von dem sie wirklich abging
    # (z. B. Zahnarzt vom Privatkonto, obwohl der Posten sonst übers Gemeinschaftskonto läuft)
    by_account: dict[Any, dict[str, dict]] = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
    item_ids = {i["id"]: i for i in items}
    for tx in transactions:
        item = item_ids.get(tx.get("item_id"))
        if _links(tx, item) and tx["date"][:4] == str(year):
            acc = tx.get("account_id") if tx.get("account_id") is not None else item.get("account_id")
            by_account[item["id"]][tx["date"][:7]][acc] += tx["amount"]

    def split_accounts(item: dict, values: list[float], sources: list[str]) -> dict[Any, list[float]]:
        home = item.get("account_id")
        out: dict[Any, list[float]] = defaultdict(lambda: [0.0] * 12)
        for i, value in enumerate(values):
            key = month_key(year, i + 1)
            parts = by_account.get(item["id"], {}).get(key) if sources[i] == "actual" else None
            if parts:
                for acc, amount in parts.items():
                    out[acc][i] += amount
                rest = value - sum(parts.values())  # z. B. Prognose über dem bisherigen Ist
                if rest:
                    out[home][i] += rest
            elif value:
                out[home][i] += value
        return out

    for item in items:
        values: list[float] = []
        sources: list[str] = []
        for month in range(1, 13):
            value, source = _item_value(item, month, ctx)
            values.append(value)
            sources.append(source)
        total = sum(values)
        item_type = item.get("type", TYPE_EXPENSE)
        per_account = split_accounts(item, values, sources) if item_type != TYPE_TRANSFER else {}

        # Kontenbilanz immer ungefiltert nach Person
        if item_type == TYPE_TRANSFER:
            account_rows[item.get("account_id")]["transfers_out"] += total
            account_rows[item.get("target_account_id")]["transfers_in"] += total
            if total:
                transfers.append({
                    "id": item["id"], "name": item.get("name", ""), "from": item.get("account_id"),
                    "to": item.get("target_account_id"), "months": values, "total": total,
                })
            continue
        for acc, vals in per_account.items():
            account_rows[acc]["income" if item_type == TYPE_INCOME else "expenses"] += sum(vals)

        if not _matches_person(item.get("person_id"), person):
            continue
        if account is not None:
            if account not in per_account and item.get("account_id") != account:
                continue
            values = list(per_account.get(account, [0.0] * 12))
            total = sum(values)
        if total == 0 and not any(values) and not _active_in_year(item, year):
            continue
        row = {
            "id": item["id"],
            "name": item.get("name", ""),
            "category_id": item.get("category_id"),
            "person_id": item.get("person_id"),
            "account_id": item.get("account_id"),
            "kind": item.get("kind", KIND_FIXED),
            "months": values,
            "sources": sources,
            "total": total,
            "due_unknown": item.get("kind") == KIND_FIXED and due_months(item) is None,
        }
        if item_type == TYPE_INCOME:
            income_items[item["id"]] = row
        else:
            expense_items[item["id"]] = row

    single_rows: list[dict] = []
    for tx in singles:
        tx_type = tx.get("type", TYPE_EXPENSE)
        if tx_type == TYPE_INCOME:
            account_rows[tx.get("account_id")]["income"] += tx["amount"]
        else:
            account_rows[tx.get("account_id")]["expenses"] += tx["amount"]
        if not (
            _matches_person(tx.get("person_id"), person)
            and _matches_account(tx.get("account_id"), account)
        ):
            continue
        single_rows.append(tx)

    for row in internal_rows.values():
        if row["from"] is not None:
            account_rows[row["from"]]["transfers_out"] += row["total"]
        if row["to"] is not None:
            account_rows[row["to"]]["transfers_in"] += row["total"]
        transfers.append(row)

    _net_cash(expense_items, single_rows, cash_account_ids(data))
    return {
        "expense_items": expense_items,
        "income_items": income_items,
        "singles": single_rows,
        "accounts": dict(account_rows),
        "outside": {**outside, "categories": list(outside_cats.values())},
        "transfers": transfers,
    }


def cash_account_ids(data: dict) -> set:
    return {a["id"] for a in data.get("accounts", []) if a.get("kind") == ACCOUNT_CASH}


def _net_cash(expense_items: dict, singles: list, cash_accounts: set) -> None:
    """Bargeldabhebungen um bar bezahlte Posten und Buchungen mindern (sonst doppelt gezählt).

    Wird in einem Monat mehr bar bezahlt als abgehoben, mindert der Rest die folgenden Abhebungen.
    """
    cash_rows = [r for r in expense_items.values() if r["kind"] == KIND_CASH]
    if not cash_rows or not cash_accounts:
        return
    spent = [0.0] * 12
    for row in expense_items.values():
        if row["kind"] != KIND_CASH and row.get("account_id") in cash_accounts:
            for i, v in enumerate(row["months"]):
                spent[i] += v
    for tx in singles:
        if tx.get("type", TYPE_EXPENSE) != TYPE_INCOME and tx.get("account_id") in cash_accounts:
            spent[tx["_month"] - 1] += tx["amount"]
    carry = 0.0
    for i in range(12):
        need = spent[i] + carry
        for row in cash_rows:
            take = min(row["months"][i], need)
            row["months"][i] -= take
            need -= take
            if take and row["sources"][i] != "covered":
                row["sources"][i] = "cash"
        carry = need
    for row in cash_rows:
        row["total"] = sum(row["months"])


def _active_in_year(item: dict, year: int) -> bool:
    return any(item_active(item, month_key(year, m)) for m in range(1, 13))


def elapsed_months(year: int, today: date) -> int:
    """Months of *year* that have started by *today* (0-12)."""
    if year < today.year:
        return 12
    if year > today.year:
        return 0
    return today.month


def analyse(
    data: dict,
    year: int,
    mode: str = MODE_DUE,
    today: date | None = None,
    person: Any = None,
    account: Any = None,
    basis: str = BASIS_PLAN,
) -> dict:
    """Full year analysis.

    *data* holds lists 'categories', 'items', 'transactions', 'accounts'
    in the shape produced by storage.Storage.snapshot().
    """
    today = today or date.today()
    own = data  # Karten als eigene Konten
    merged = merge_cards(data)
    cards = cards_of(data, account)
    if cards:
        data = merged
    values = _year_values(data, year, mode, today, person, account, basis)
    prev = _year_values(data, year - 1, mode, today, person, account, basis)

    categories = sorted(
        data.get("categories", []), key=lambda c: (c.get("sort", 0), c.get("name", ""))
    )
    cat_rows: dict[Any, dict] = {}
    for cat in categories:
        cat_rows[cat["id"]] = {
            "id": cat["id"],
            "name": cat["name"],
            "color": cat.get("color"),
            "icon": cat.get("icon"),
            "months": [0.0] * 12,
            "total": 0.0,
            "fixed": 0.0,
            "variable": 0.0,
            "prev_total": 0.0,
            "items": [],
            "singles": {"months": [0.0] * 12, "total": 0.0, "count": 0},
        }

    def _cat(cat_id: Any) -> dict:
        if cat_id not in cat_rows:
            cat_rows[cat_id] = {
                "id": cat_id,
                "name": "Ohne Bereich",
                "color": None,
                "icon": None,
                "months": [0.0] * 12,
                "total": 0.0,
                "fixed": 0.0,
                "variable": 0.0,
                "prev_total": 0.0,
                "items": [],
                "singles": {"months": [0.0] * 12, "total": 0.0, "count": 0},
            }
        return cat_rows[cat_id]

    for row in values["expense_items"].values():
        cat = _cat(row["category_id"])
        cat["items"].append(row)
        for i, v in enumerate(row["months"]):
            cat["months"][i] += v
        cat["total"] += row["total"]
        if row["kind"] in VARIABLE_KINDS:
            cat["variable"] += row["total"]
        else:
            cat["fixed"] += row["total"]

    income_months = [0.0] * 12
    for row in values["income_items"].values():
        for i, v in enumerate(row["months"]):
            income_months[i] += v

    for tx in values["singles"]:
        idx = tx["_month"] - 1
        if tx.get("type", TYPE_EXPENSE) == TYPE_INCOME:
            income_months[idx] += tx["amount"]
            continue
        cat = _cat(tx.get("category_id"))
        cat["singles"]["months"][idx] += tx["amount"]
        cat["singles"]["total"] += tx["amount"]
        cat["singles"]["count"] += 1
        cat["months"][idx] += tx["amount"]
        cat["total"] += tx["amount"]
        cat["variable"] += tx["amount"]

    for row in prev["expense_items"].values():
        _cat(row["category_id"])["prev_total"] += row["total"]
    for tx in prev["singles"]:
        if tx.get("type", TYPE_EXPENSE) != TYPE_INCOME:
            _cat(tx.get("category_id"))["prev_total"] += tx["amount"]

    months_total = [0.0] * 12
    for cat in cat_rows.values():
        for i, v in enumerate(cat["months"]):
            months_total[i] += v
        cat["items"].sort(key=lambda r: -r["total"])

    expenses_year = sum(months_total)
    elapsed = elapsed_months(year, today)
    so_far = sum(months_total[:elapsed])
    fixed_year = sum(c["fixed"] for c in cat_rows.values())
    variable_year = sum(c["variable"] for c in cat_rows.values())
    income_year = sum(income_months)
    prev_year = sum(c["prev_total"] for c in cat_rows.values())
    # Mit Kontofilter zählen Umbuchungen von/zu anderen Konten in den Saldo (sonst steht das Weitergeleitete als "übrig" da)
    transfers_in = [0.0] * 12
    transfers_out = [0.0] * 12
    if account is not None:
        for tr in values["transfers"]:
            if tr["to"] == account and tr["from"] != account:
                for i, v in enumerate(tr["months"]):
                    transfers_in[i] += v
            elif tr["from"] == account and tr["to"] != account:
                for i, v in enumerate(tr["months"]):
                    transfers_out[i] += v
    transfer_net = sum(transfers_in) - sum(transfers_out)

    for cat in cat_rows.values():
        cat["share"] = cat["total"] / expenses_year if expenses_year else 0.0

    account_names = {a["id"]: a for a in data.get("accounts", [])}
    accounts = []
    # Konten mit ihren Kreditkarten zusammengerechnet, dazu jede Karte einzeln (parent_id gesetzt)
    account_sums = values["accounts"]
    if merged is not own:
        single = values["accounts"] if not cards else _year_values(own, year, mode, today, None, None, basis)["accounts"]
        together = values["accounts"] if cards else _year_values(merged, year, mode, today, None, None, basis)["accounts"]
        zero = {"income": 0.0, "transfers_in": 0.0, "transfers_out": 0.0, "expenses": 0.0}
        card_ids = [a["id"] for a in own.get("accounts", []) if a.get("parent_id") is not None]
        account_sums = {**{k: v for k, v in together.items() if k not in card_ids},
                        **{a["parent_id"]: together.get(a["parent_id"], zero)
                           for a in own.get("accounts", []) if a.get("parent_id") is not None},
                        **{k: single.get(k, zero) for k in card_ids}}
    for acc_id, sums in account_sums.items():
        acc = account_names.get(acc_id)
        monthly = {k: v / 12 for k, v in sums.items()}
        monthly["balance"] = (
            monthly["income"]
            + monthly["transfers_in"]
            - monthly["transfers_out"]
            - monthly["expenses"]
        )
        accounts.append(
            {
                "id": acc_id,
                "name": acc["name"] if acc else "Ohne Konto",
                "kind": acc.get("kind") if acc else None,
                "parent_id": acc.get("parent_id") if acc else None,
                "sort": acc.get("sort", 0) if acc else 999,
                **monthly,
            }
        )
    accounts.sort(key=lambda a: (a["sort"], a["name"]))

    # Aufstellung je Person: immer alle Personen (unabhängig vom Personenfilter), Konto-Filter gilt
    if person is None:
        every, every_prev = values, prev
    else:
        every = _year_values(data, year, mode, today, None, account, basis)
        every_prev = _year_values(data, year - 1, mode, today, None, account, basis)
    persons = _person_rows(data, every, every_prev)

    hidden = excluded_categories(data)
    result_categories = [
        c
        for c in cat_rows.values()
        if c["id"] not in hidden and (c["total"] or c["prev_total"] or c["items"] or c["id"] in {x["id"] for x in categories})
    ]

    return {
        "year": year,
        "mode": mode,
        "basis": basis,
        "elapsed_months": elapsed,
        "totals": {
            "expenses_year": expenses_year,
            "expenses_so_far": so_far,
            "avg_month": expenses_year / 12,
            "fixed_year": fixed_year,
            "variable_year": variable_year,
            "income_year": income_year,
            "balance_year": income_year - expenses_year + transfer_net,
            "transfers_in_months": transfers_in,
            "transfers_out_months": transfers_out,
            "prev_expenses_year": prev_year,
            # False: das Vorjahr besteht nur aus Planwerten (kein echter Vergleich)
            "prev_has_actuals": bool(prev["singles"]) or any(
                src in ("actual", "covered", "override")
                for row in prev["expense_items"].values() for src in row["sources"]
            ),
            "months": months_total,
            "income_months": income_months,
        },
        "categories": result_categories,
        "persons": persons,
        "incomes": _income_rows(values),
        "transfers": [
            t for t in values["transfers"]
            if account is not None and (t["from"] == account) != (t["to"] == account)
        ],
        "upcoming": upcoming(data, today, person, account),
        "pace": pace(data, year, today, person, account),
        "accounts": accounts,
        "account_parts": _account_parts(own, account, cards, year, mode, today, person, basis),
        "outside": values["outside"],
        "current_month": _current_month(data, year, today, months_total, person, account),
        "hints": _hints(data, year, today),
        "monthly_fixed": monthly_fixed(data, today),
    }


def _account_parts(
    data: dict, account: Any, cards: list, year: int, mode: str, today: date, person: Any, basis: str
) -> list[dict]:
    """Ausgaben je Konto hinter dem Kontofilter: das Girokonto selbst und jede seiner Karten."""
    if not cards:
        return []
    names = {a["id"]: a.get("name", "") for a in data.get("accounts", [])}
    parts = []
    for acc in [account, *cards]:
        values = _year_values(data, year, mode, today, person, acc, basis)
        months = [0.0] * 12
        for row in values["expense_items"].values():
            for i, v in enumerate(row["months"]):
                months[i] += v
        for tx in values["singles"]:
            if tx.get("type", TYPE_EXPENSE) != TYPE_INCOME:
                months[tx["_month"] - 1] += tx["amount"]
        parts.append({"id": acc, "name": names.get(acc, ""), "months": months, "total": sum(months)})
    return parts


def _person_rows(data: dict, values: dict, prev: dict) -> list[dict]:
    """Ausgaben je Person (None = Familie): Monate, Summe, Vorjahr, fix/variabel, Bereiche."""
    rows: dict[Any, dict] = {}

    def _row(pid: Any) -> dict:
        if pid not in rows:
            rows[pid] = {
                "id": pid, "months": [0.0] * 12, "total": 0.0, "prev_total": 0.0,
                "fixed": 0.0, "variable": 0.0, "singles": 0.0, "categories": {},
            }
        return rows[pid]

    def _add_cat(row: dict, cat_id: Any, idx: int | None, months: list | None, amount: float) -> None:
        cat = row["categories"].setdefault(cat_id, {"id": cat_id, "months": [0.0] * 12, "total": 0.0})
        if months is not None:
            for i, v in enumerate(months):
                cat["months"][i] += v
        else:
            cat["months"][idx] += amount
        cat["total"] += amount

    for item in values["expense_items"].values():
        row = _row(item.get("person_id"))
        for i, v in enumerate(item["months"]):
            row["months"][i] += v
        row["total"] += item["total"]
        row["variable" if item["kind"] in VARIABLE_KINDS else "fixed"] += item["total"]
        _add_cat(row, item.get("category_id"), None, item["months"], item["total"])
    for tx in values["singles"]:
        if tx.get("type", TYPE_EXPENSE) == TYPE_INCOME:
            continue
        row = _row(tx.get("person_id"))
        idx = tx["_month"] - 1
        row["months"][idx] += tx["amount"]
        row["total"] += tx["amount"]
        row["variable"] += tx["amount"]
        row["singles"] += tx["amount"]
        _add_cat(row, tx.get("category_id"), idx, None, tx["amount"])
    for item in prev["expense_items"].values():
        _row(item.get("person_id"))["prev_total"] += item["total"]
    for tx in prev["singles"]:
        if tx.get("type", TYPE_EXPENSE) != TYPE_INCOME:
            _row(tx.get("person_id"))["prev_total"] += tx["amount"]

    known = {p["id"]: p for p in data.get("persons", [])}
    total = sum(r["total"] for r in rows.values())
    result = []
    for pid, row in rows.items():
        if not (row["total"] or row["prev_total"]):
            continue
        person = known.get(pid)
        row["name"] = "Familie" if pid is None else (person["name"] if person else "Unbekannt")
        row["color"] = person.get("color") if person else None
        row["sort"] = -1 if pid is None else (person.get("sort", 0) if person else 999)
        row["share"] = row["total"] / total if total else 0.0
        row["categories"] = sorted(row["categories"].values(), key=lambda c: -c["total"])
        result.append(row)
    result.sort(key=lambda r: (r["sort"], r["name"]))
    return result


def _income_rows(values: dict) -> list[dict]:
    """Einnahmen nach Quelle (Posten, Einzelbuchungen als "Sonstige Einnahmen") für das Geldfluss-Bild."""
    rows = [
        {"id": r["id"], "name": r["name"], "months": list(r["months"]), "total": r["total"]}
        for r in values["income_items"].values() if r["total"]
    ]
    other = [0.0] * 12
    for tx in values["singles"]:
        if tx.get("type", TYPE_EXPENSE) == TYPE_INCOME:
            other[tx["_month"] - 1] += tx["amount"]
    if any(other):
        rows.append({"id": "other", "name": "Sonstige Einnahmen", "months": other, "total": sum(other)})
    rows.sort(key=lambda r: -r["total"])
    return rows


UPCOMING_MONTHS = 6


def upcoming(data: dict, today: date, person: Any = None, account: Any = None) -> dict:
    """Große Zahlungen voraus: nicht monatliche feste Ausgaben der nächsten Monate und die nötige Rücklage.

    Rücklage = Jahressumme dieser Posten / 12 (so viel im Monat zurücklegen, damit nichts ein Loch reißt).
    """
    hidden = excluded_categories(data)
    current = month_key(today.year, today.month)
    actuals = collect_actuals(data)
    months = []
    y, m = today.year, today.month
    for _ in range(UPCOMING_MONTHS):
        months.append((y, m))
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    rows = []
    reserve = 0.0
    for item in data.get("items", []):
        if item.get("type", TYPE_EXPENSE) != TYPE_EXPENSE or item.get("kind", KIND_FIXED) != KIND_FIXED:
            continue
        if item.get("interval", 1) == 1 or item.get("category_id") in hidden or not item.get("active", True):
            continue
        if not (_matches_person(item.get("person_id"), person) and _matches_account(item.get("account_id"), account)):
            continue
        if item_active(item, current):
            reserve += monthly_equivalent(item, current)
        due = due_months(item)
        if due is None:
            continue
        for yy, mm in months:
            if mm not in due:
                continue
            value = due_value(item, yy, mm)
            if not value:
                continue
            key = month_key(yy, mm)
            rows.append({
                "id": item["id"], "name": item.get("name", ""), "category_id": item.get("category_id"),
                "person_id": item.get("person_id"), "month": key, "amount": value,
                "paid": actuals.get(item["id"], {}).get(key, 0.0),
            })
    rows.sort(key=lambda r: (r["month"], -r["amount"]))
    return {
        "months": [month_key(yy, mm) for yy, mm in months],
        "items": rows,
        "reserve": reserve,
        "year": reserve * 12,
    }


PACE_MONTHS = 6  # so viele Vormonate mit Buchungen bilden den "üblichen" Verlauf


def pace(data: dict, year: int, today: date, person: Any = None, account: Any = None) -> dict | None:
    """Monats-Tempo: gebuchte Ausgaben im laufenden Monat Tag für Tag gegen den üblichen Verlauf.

    Üblich = Mittel der aufsummierten Tageswerte der letzten Monate mit Buchungen (bis 6).
    Nur im laufenden Jahr.
    """
    if year != today.year:
        return None
    hidden = excluded_categories(data)
    by_month: dict[str, list[float]] = defaultdict(lambda: [0.0] * 31)
    for tx in data.get("transactions", []):
        if tx.get("type", TYPE_EXPENSE) != TYPE_EXPENSE or tx.get("category_id") in hidden:
            continue
        if not (_matches_person(tx.get("person_id"), person) and _matches_account(tx.get("account_id"), account)):
            continue
        day = min(31, max(1, int(tx["date"][8:10])))
        by_month[tx["date"][:7]][day - 1] += tx["amount"]
    current = month_key(today.year, today.month)
    previous = sorted((k for k in by_month if k < current), reverse=True)[:PACE_MONTHS]
    if not previous:
        return None

    def _cum(days: list[float]) -> list[float]:
        out, run = [], 0.0
        for v in days:
            run += v
            out.append(run)
        return out

    typical = [sum(col) / len(previous) for col in zip(*(_cum(by_month[k]) for k in previous))]
    now = _cum(by_month.get(current, [0.0] * 31))[: today.day]
    return {
        "month": today.month,
        "day": today.day,
        "days": _days_in_month(today.year, today.month),
        "current": now,
        "typical": typical,
        "months_used": len(previous),
    }


def _days_in_month(year: int, month: int) -> int:
    nxt = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    return (nxt - date(year, month, 1)).days


def _current_month(data: dict, year: int, today: date, months_total: list, person: Any, account: Any) -> dict | None:
    """Laufender Monat: schon gebucht gegen erwartet (nur im aktuellen Jahr)."""
    if year != today.year:
        return None
    hidden = excluded_categories(data)
    key = month_key(today.year, today.month)
    booked = sum(
        tx["amount"] for tx in data.get("transactions", [])
        if tx["date"].startswith(key) and tx.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
        and tx.get("category_id") not in hidden
        and _matches_person(tx.get("person_id"), person) and _matches_account(tx.get("account_id"), account)
    )
    return {"month": today.month, "booked": booked, "expected": months_total[today.month - 1]}


def monthly_fixed(data: dict, today: date) -> dict:
    """Feste Kosten, die jeden Monat wiederkehren (keine Jahres-/Quartalsposten, keine Einmalausgaben).

    Betrag je Posten: die zuletzt gebuchte Abbuchung (Monat vor dem laufenden), sonst der Planwert.
    """
    current = month_key(today.year, today.month)
    hidden = excluded_categories(data)
    actuals = collect_actuals(data)
    counts = collect_counts(data)
    rows = []
    income = 0.0
    for item in data.get("items", []):
        if not item.get("active", True) or item.get("interval", 1) != 1 or not item_active(item, current):
            continue
        if item.get("kind") != KIND_FIXED or item.get("category_id") in hidden:
            continue
        plan = amount_valid(item, current)
        # Monate mit genau einer Abbuchung (verschobene Doppelabbuchungen am Monatswechsel zählen nicht)
        n = counts.get(item["id"], {})
        booked = sorted((k, v) for k, v in actuals.get(item["id"], {}).items() if k < current and n.get(k, 1) == 1)
        amount, source, last = plan, "plan", None
        if booked:
            last, amount = booked[-1]
            source = "actual"
        if item.get("type", TYPE_EXPENSE) == TYPE_INCOME:
            income += amount
            continue
        if item.get("type", TYPE_EXPENSE) != TYPE_EXPENSE or not amount:
            continue
        rows.append({
            "id": item["id"], "name": item["name"], "category_id": item.get("category_id"),
            "person_id": item.get("person_id"), "account_id": item.get("account_id"),
            "amount": amount, "plan": plan, "source": source, "last": last,
        })
    rows.sort(key=lambda r: -r["amount"])
    return {"items": rows, "total": sum(r["amount"] for r in rows), "income": income, "month": current}


def _hints(data: dict, year: int, today: date | None = None) -> dict:
    """Items that need attention (due month unknown, no amount, never booked)."""
    due_unknown = []
    no_amount = []
    never_booked = []
    today = today or date.today()
    current = month_key(today.year, today.month)
    imported = imported_months(data)
    hidden = excluded_categories(data)
    booked_items = {
        tx.get("item_id") for tx in data.get("transactions", [])
        if tx["date"][:4] == str(year) and tx.get("item_id") is not None
    }
    for item in data.get("items", []):
        if not _active_in_year(item, year):
            continue
        if item.get("kind") == KIND_FIXED and due_months(item) is None:
            due_unknown.append(item["id"])
        if amount_valid(item, month_key(year, 12)) == 0:
            no_amount.append(item["id"])
        elif (
            item.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
            and item.get("kind") in (KIND_FIXED, KIND_VARIABLE)
            and item.get("category_id") not in hidden
            and item["id"] not in booked_items
            and _never_booked(item, year, current, imported)
        ):
            never_booked.append(item["id"])
    return {"due_unknown": due_unknown, "no_amount": no_amount, "never_booked": never_booked}


def _never_booked(item: dict, year: int, current: str, imported: set) -> bool:
    """Ein fälliger Monat ist vorbei und der Kontoauszug dafür liegt vor - trotzdem keine Buchung."""
    due = due_months(item)
    for month in range(1, 13):
        key = month_key(year, month)
        if key >= current or not item_active(item, key):
            continue
        if due is not None and month not in due:
            continue
        acc = item.get("account_id")
        if (acc, key) in imported or (acc is None and any(k == key for _a, k in imported)):
            return True
    return False


def summary(data: dict, today: date | None = None) -> dict:
    """Small summary for sensors (current month and year, both modes)."""
    today = today or date.today()
    due = analyse(data, today.year, MODE_DUE, today)
    spread = analyse(data, today.year, MODE_SPREAD, today)
    idx = today.month - 1
    fixed_month = 0.0
    for cat in spread["categories"]:
        for item in cat["items"]:
            if item["kind"] == KIND_FIXED:
                fixed_month += item["months"][idx]
    nxt = forecast(data, today, months=1, mode=MODE_DUE)["months"][0]
    return {
        "month_due": due["totals"]["months"][idx],
        "month_spread": spread["totals"]["months"][idx],
        "year_expected": due["totals"]["expenses_year"],
        "year_so_far": due["totals"]["expenses_so_far"],
        "fixed_month": fixed_month,
        "categories_year": {c["name"]: c["total"] for c in due["categories"] if c["total"]},
        "next_month": nxt["total"],
        "next_month_key": nxt["key"],
        "next_month_variable": nxt["variable"],
    }


def forecast(
    data: dict,
    today: date | None = None,
    months: int = 3,
    mode: str = MODE_SPREAD,
    person: Any = None,
    account: Any = None,
) -> dict:
    """Prognose der nächsten Monate und je variablem Posten."""
    today = today or date.today()
    if cards_of(data, account):
        data = merge_cards(data)
    hidden = excluded_categories(data)
    items = [i for i in data.get("items", []) if i.get("category_id") not in hidden]
    item_by_id = {i["id"]: i for i in items}
    actuals = collect_actuals(data)

    cash_accounts = cash_account_ids(data)
    variable = [
        i for i in items
        if i.get("kind") in VARIABLE_KINDS and i.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
    ]
    details = {i["id"]: forecast_item(i, actuals.get(i["id"], {}), today) for i in variable}
    ctx_by_year: dict[int, _Context] = {}

    def ctx_for(year: int) -> _Context:
        if year not in ctx_by_year:
            ctx_by_year[year] = _Context(
                year=year, today=today, mode=mode, actuals=actuals,
                forecasts={k: v["forecast"] for k, v in details.items()},
                counts=collect_counts(data),
            )
        return ctx_by_year[year]

    # Einzelausgaben ohne Posten: Ø der letzten abgeschlossenen Monate
    window = []
    y, m = today.year, today.month
    for _ in range(FORECAST_MONTHS):
        m -= 1
        if m == 0:
            y, m = y - 1, 12
        window.append(month_key(y, m))
    singles_sum = 0.0
    singles_seen = False
    singles_cat: dict[Any, float] = defaultdict(float)
    for tx in data.get("transactions", []):
        if tx.get("type", TYPE_EXPENSE) != TYPE_EXPENSE or is_linked_actual(tx, item_by_id):
            continue
        if tx.get("category_id") in hidden:
            continue
        if not (_matches_person(tx.get("person_id"), person) and _matches_account(tx.get("account_id"), account)):
            continue
        if tx["date"][:7] in window:
            singles_sum += tx["amount"]
            singles_cat[tx.get("category_id")] += tx["amount"]
            singles_seen = True
    singles_avg = singles_sum / FORECAST_MONTHS if singles_seen else 0.0

    month_rows = []
    y, m = today.year, today.month
    for _ in range(months):
        m += 1
        if m == 13:
            y, m = y + 1, 1
        ctx = ctx_for(y)
        fixed = variable_sum = 0.0
        cash_spent = 0.0
        cash_rows: list = []
        by_cat: dict[Any, float] = defaultdict(float)
        for cat_id, total in singles_cat.items():
            by_cat[cat_id] += total / FORECAST_MONTHS
        for item in items:
            if item.get("type", TYPE_EXPENSE) != TYPE_EXPENSE:
                continue
            if not (_matches_person(item.get("person_id"), person) and _matches_account(item.get("account_id"), account)):
                continue
            value, _source = _item_value(item, m, ctx)
            if item.get("kind") == KIND_CASH:
                cash_rows.append((item, value))
                continue
            if item.get("account_id") in cash_accounts:
                cash_spent += value
            by_cat[item.get("category_id")] += value
            if item.get("kind") in VARIABLE_KINDS:
                variable_sum += value
            else:
                fixed += value
        for item, value in cash_rows:  # Abhebungen abzüglich bar bezahlter Posten
            net = max(0.0, value - cash_spent)
            cash_spent = max(0.0, cash_spent - value)
            by_cat[item.get("category_id")] += net
            variable_sum += net
        month_rows.append({
            "key": month_key(y, m),
            "fixed": fixed,
            "variable": variable_sum,
            "singles": singles_avg,
            "total": fixed + variable_sum + singles_avg,
            "categories": [{"id": k, "value": v} for k, v in by_cat.items() if v],
        })

    rows = []
    for item in variable:
        if not item.get("active", True) or item.get("irregular"):
            continue
        if not (_matches_person(item.get("person_id"), person) and _matches_account(item.get("account_id"), account)):
            continue
        d = details[item["id"]]
        occ = occurrences_per_year(item)
        rows.append({
            "id": item["id"],
            "name": item.get("name", ""),
            "category_id": item.get("category_id"),
            "person_id": item.get("person_id"),
            "interval": item.get("interval", 1),
            **d,
            # Betrag je Fälligkeit, wenn die Schätzung auf die Prognose gesetzt wird
            "suggested_amount": round(d["forecast"] * 12 / occ) if occ else None,
        })
    rows.sort(key=lambda r: -r["forecast"])
    return {
        "months": month_rows,
        "items": rows,
        "singles_avg": singles_avg,
        "with_data": sum(1 for r in rows if r["months"]),
    }


def iter_months(year: int) -> Iterable[str]:
    """Yield 'YYYY-MM' for every month of the year."""
    for m in range(1, 13):
        yield month_key(year, m)


def tax_status(tx: dict, item: dict | None) -> int | None:
    """Steuer-Kennzeichen einer Buchung: eigenes, sonst das des Postens, sonst None (ungeprüft)."""
    if tx.get("tax") is not None:
        return tx["tax"]
    if item is not None and item.get("tax") is not None:
        return item["tax"]
    return None


def tax_review(data: dict, year: int, today: date | None = None) -> dict:
    """Was für die Steuer im Kalenderjahr noch nicht eingeordnet ist."""
    today = today or date.today()
    item_by_id = {i["id"]: i for i in data.get("items", [])}
    values = _year_values(data, year, MODE_DUE, today)
    totals = {**values["expense_items"], **values["income_items"]}
    tx_count: dict[int, int] = defaultdict(int)
    open_ids: set = set()
    open_tx, counts = [], {"relevant": 0, "not_relevant": 0, "open": 0}
    for tx in data.get("transactions", []):
        if not tx["date"].startswith(f"{year:04d}-"):
            continue
        item = item_by_id.get(tx.get("item_id"))
        if item is not None:
            tx_count[item["id"]] += 1
        status = tax_status(tx, item)
        counts["open" if status is None else "relevant" if status else "not_relevant"] += 1
        # Buchungen eines ungeprüften Postens werden über den Posten entschieden
        if status is None and item is None and tx.get("id") not in open_ids:
            # das Kennzeichen gilt für die ganze Buchung: aufgeteilte erscheinen einmal mit vollem Betrag
            open_ids.add(tx.get("id"))
            open_tx.append({**tx, "amount": tx.get("full_amount", tx["amount"])})
    open_items = []
    for item in data.get("items", []):
        if item.get("tax") is not None or item.get("type") == TYPE_TRANSFER:
            continue
        row = totals.get(item["id"])
        if row is None and not tx_count.get(item["id"]):
            continue
        open_items.append({
            "id": item["id"], "name": item.get("name", ""), "type": item.get("type", TYPE_EXPENSE),
            "category_id": item.get("category_id"), "person_id": item.get("person_id"),
            "active": item.get("active", True), "total": row["total"] if row else 0.0,
            "transactions": tx_count.get(item["id"], 0),
        })
    open_items.sort(key=lambda r: -r["total"])
    open_tx.sort(key=lambda t: (t["date"], t["id"]))
    return {"year": year, "items": open_items, "transactions": open_tx, "counts": counts}


def tax_export(data: dict, year: int, today: date | None = None) -> dict:
    """Alle steuerlich relevanten Einträge eines Kalenderjahres.

    Buchungen mit Datum; für relevante Posten ohne Buchung im Monat der Planwert nach Fälligkeit.
    """
    today = today or date.today()
    item_by_id = {i["id"]: i for i in data.get("items", [])}
    rows = []
    for tx in data.get("transactions", []):
        if not tx["date"].startswith(f"{year:04d}-"):
            continue
        item = item_by_id.get(tx.get("item_id"))
        if tax_status(tx, item) != 1:
            continue
        rows.append({
            "date": tx["date"], "amount": tx["amount"], "type": tx.get("type", TYPE_EXPENSE),
            "category_id": tx.get("category_id"), "item_id": tx.get("item_id"),
            "item": item.get("name") if item else None, "person_id": tx.get("person_id"),
            "account_id": tx.get("account_id"), "counterparty": tx.get("counterparty") or "",
            "note": tx.get("note") or "", "source": "booking",
        })
    values = _year_values(data, year, MODE_DUE, today)
    for row in [*values["expense_items"].values(), *values["income_items"].values()]:
        item = item_by_id[row["id"]]
        if item.get("tax") != 1:
            continue
        for i, (value, src) in enumerate(zip(row["months"], row["sources"], strict=True)):
            if src in ("actual", "covered") or not value:
                continue
            rows.append({
                "date": f"{month_key(year, i + 1)}-01", "amount": round(value),
                "type": item.get("type", TYPE_EXPENSE), "category_id": item.get("category_id"),
                "item_id": item["id"], "item": item.get("name"), "person_id": item.get("person_id"),
                "account_id": item.get("account_id"), "counterparty": "", "note": "",
                "source": "plan",
            })
    rows.sort(key=lambda r: (r["date"], r["item"] or ""))
    return {
        "year": year, "rows": rows,
        "expenses": sum(r["amount"] for r in rows if r["type"] != TYPE_INCOME),
        "income": sum(r["amount"] for r in rows if r["type"] == TYPE_INCOME),
    }
