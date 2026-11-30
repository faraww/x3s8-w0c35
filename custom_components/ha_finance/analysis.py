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

FAMILY = "family"  # Filterwert für "der Familie zugeordnet" (person_id None)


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


FORECAST_MONTHS = 6  # so viele abgeschlossene Monate mit Istwerten fließen ein
FORECAST_PRIOR_WEIGHT = 2  # die Schätzung zählt wie 2 Monate


def collect_actuals(data: dict) -> dict[int, dict[str, float]]:
    """Ist je Ausgaben-Posten und Monat aus verknüpften Buchungen (alle Jahre)."""
    item_by_id = {i["id"]: i for i in data.get("items", [])}
    result: dict[int, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for tx in data.get("transactions", []):
        item = item_by_id.get(tx.get("item_id"))
        if (
            item is not None
            and item.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
            and tx.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
        ):
            result[item["id"]][tx["date"][:7]] += tx["amount"]
    return {k: dict(v) for k, v in result.items()}


def is_linked_actual(tx: dict, item_by_id: dict) -> bool:
    item = item_by_id.get(tx.get("item_id"))
    return (
        item is not None
        and item.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
        and tx.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
    )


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
    low = high = None
    if n >= 3:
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
    acts = ctx.actuals.get(item["id"], {}) if is_expense else {}
    actual = acts.get(key)

    if is_expense and item.get("kind") == KIND_VARIABLE:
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
        return _plan_value(item, month, ctx)

    if acts:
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
) -> dict:
    """Compute per-category, per-item and per-account values for one year."""
    items = data.get("items", [])
    transactions = data.get("transactions", [])
    item_by_id = {i["id"]: i for i in items}

    singles: list[dict] = []
    for tx in transactions:
        y, m = _parse_month(tx["date"])
        if y == year and not is_linked_actual(tx, item_by_id):
            singles.append({**tx, "_month": m})

    actuals = collect_actuals(data)
    forecasts = {
        item["id"]: forecast_item(item, actuals.get(item["id"], {}), today)["forecast"]
        for item in items
        if item.get("kind") == KIND_VARIABLE and item.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
    }
    ctx = _Context(year=year, today=today, mode=mode, actuals=actuals, forecasts=forecasts)

    expense_items: dict[int, dict] = {}
    income_items: dict[int, dict] = {}
    account_rows: dict[Any, dict] = defaultdict(
        lambda: {"income": 0.0, "transfers_in": 0.0, "transfers_out": 0.0, "expenses": 0.0}
    )

    for item in items:
        values: list[float] = []
        sources: list[str] = []
        for month in range(1, 13):
            value, source = _item_value(item, month, ctx)
            values.append(value)
            sources.append(source)
        total = sum(values)
        item_type = item.get("type", TYPE_EXPENSE)

        # Kontenbilanz immer ungefiltert nach Person
        if item_type == TYPE_TRANSFER:
            account_rows[item.get("account_id")]["transfers_out"] += total
            account_rows[item.get("target_account_id")]["transfers_in"] += total
            continue
        if item_type == TYPE_INCOME:
            account_rows[item.get("account_id")]["income"] += total
        else:
            account_rows[item.get("account_id")]["expenses"] += total

        if not (
            _matches_person(item.get("person_id"), person)
            and _matches_account(item.get("account_id"), account)
        ):
            continue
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
            "due_unknown": due_months(item) is None,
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

    return {
        "expense_items": expense_items,
        "income_items": income_items,
        "singles": single_rows,
        "accounts": dict(account_rows),
    }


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
) -> dict:
    """Full year analysis.

    *data* holds lists 'categories', 'items', 'transactions', 'accounts'
    in the shape produced by storage.Storage.snapshot().
    """
    today = today or date.today()
    values = _year_values(data, year, mode, today, person, account)
    prev = _year_values(data, year - 1, mode, today, person, account)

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
        if row["kind"] == KIND_VARIABLE:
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

    for cat in cat_rows.values():
        cat["share"] = cat["total"] / expenses_year if expenses_year else 0.0

    account_names = {a["id"]: a for a in data.get("accounts", [])}
    accounts = []
    for acc_id, sums in values["accounts"].items():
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
                "sort": acc.get("sort", 0) if acc else 999,
                **monthly,
            }
        )
    accounts.sort(key=lambda a: (a["sort"], a["name"]))

    result_categories = [
        c
        for c in cat_rows.values()
        if c["total"] or c["prev_total"] or c["items"] or c["id"] in {x["id"] for x in categories}
    ]

    return {
        "year": year,
        "mode": mode,
        "elapsed_months": elapsed,
        "totals": {
            "expenses_year": expenses_year,
            "expenses_so_far": so_far,
            "avg_month": expenses_year / 12,
            "fixed_year": fixed_year,
            "variable_year": variable_year,
            "income_year": income_year,
            "balance_year": income_year - expenses_year,
            "prev_expenses_year": prev_year,
            "months": months_total,
            "income_months": income_months,
        },
        "categories": result_categories,
        "accounts": accounts,
        "hints": _hints(data, year),
    }


def _hints(data: dict, year: int) -> dict:
    """Items that need attention (due month unknown, no amount)."""
    due_unknown = []
    no_amount = []
    for item in data.get("items", []):
        if not _active_in_year(item, year):
            continue
        if due_months(item) is None:
            due_unknown.append(item["id"])
        if amount_valid(item, month_key(year, 12)) == 0:
            no_amount.append(item["id"])
    return {"due_unknown": due_unknown, "no_amount": no_amount}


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
    items = data.get("items", [])
    item_by_id = {i["id"]: i for i in items}
    actuals = collect_actuals(data)
    current = month_key(today.year, today.month)

    variable = [
        i for i in items
        if i.get("kind") == KIND_VARIABLE and i.get("type", TYPE_EXPENSE) == TYPE_EXPENSE
    ]
    details = {i["id"]: forecast_item(i, actuals.get(i["id"], {}), today) for i in variable}
    ctx_by_year: dict[int, _Context] = {}

    def ctx_for(year: int) -> _Context:
        if year not in ctx_by_year:
            ctx_by_year[year] = _Context(
                year=year, today=today, mode=mode, actuals=actuals,
                forecasts={k: v["forecast"] for k, v in details.items()},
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
    for tx in data.get("transactions", []):
        if tx.get("type", TYPE_EXPENSE) != TYPE_EXPENSE or is_linked_actual(tx, item_by_id):
            continue
        if not (_matches_person(tx.get("person_id"), person) and _matches_account(tx.get("account_id"), account)):
            continue
        if tx["date"][:7] in window:
            singles_sum += tx["amount"]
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
        for item in items:
            if item.get("type", TYPE_EXPENSE) != TYPE_EXPENSE:
                continue
            if not (_matches_person(item.get("person_id"), person) and _matches_account(item.get("account_id"), account)):
                continue
            value, _source = _item_value(item, m, ctx)
            if item.get("kind") == KIND_VARIABLE:
                variable_sum += value
            else:
                fixed += value
        month_rows.append({
            "key": month_key(y, m),
            "fixed": fixed,
            "variable": variable_sum,
            "singles": singles_avg,
            "total": fixed + variable_sum + singles_avg,
        })

    rows = []
    for item in variable:
        if not item.get("active", True):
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
