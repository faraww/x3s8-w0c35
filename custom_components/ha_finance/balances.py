"""Kontostand zum Stichtag abgleichen (reine Funktionen, ohne Home Assistant).

Zwischen zwei eingetragenen Kontoständen muss die Summe der erfassten Bewegungen des Kontos die Differenz ergeben:
Einnahmen − Ausgaben (Gutschriften mindern die Ausgaben) + Umbuchungen herein − Umbuchungen hinaus. Weicht das ab,
fehlen Buchungen (z. B. übersprungene Umbuchungen, nicht importierte Zeiträume) oder es ist etwas doppelt.
Umbuchungen zählen mit ihrem Ist-Wert im Monat; ohne Ist-Wert mit dem Plan, wenn der Monat schon begonnen hat
(als „geplant“ ausgewiesen, damit die Annahme sichtbar bleibt).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from .analysis import TYPE_INCOME, TYPE_TRANSFER, amount_valid, due_months, item_active


def _months_between(start: str, end: str) -> list[str]:
    """Monate (JJJJ-MM) von start bis end einschließlich."""
    y, m = int(start[:4]), int(start[5:7])
    out = []
    while f"{y:04d}-{m:02d}" <= end[:7]:
        out.append(f"{y:04d}-{m:02d}")
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


def movements(data: dict, account_id: int, start: str, end: str, today: date, lines: list[dict] | None = None) -> list[dict]:
    """Bewegungen des Kontos mit start < Datum <= end: [{date, amount (vorzeichenbehaftet), kind, label, plan}]."""
    items = {i["id"]: i for i in data.get("items", [])}
    out: list[dict] = []
    for tx in data.get("transactions", []):
        if not (start < tx["date"] <= end):
            continue
        acc = tx.get("account_id")
        if acc is None:
            acc = (items.get(tx.get("item_id")) or {}).get("account_id")
        if acc != account_id:
            continue
        income = tx.get("type") == TYPE_INCOME
        out.append({
            "date": tx["date"], "amount": tx["amount"] if income else -tx["amount"],
            "kind": "income" if income else "expense", "label": tx.get("counterparty") or tx.get("note") or "",
            "plan": False, "tx_id": tx["id"],
        })
    # Umbuchungen: Datum aus den importierten Zeilen, sonst Monatsanfang
    first_line: dict[tuple, str] = {}
    for ln in lines or []:
        k = (ln["item_id"], ln["month"])
        if k not in first_line or ln["date"] < first_line[k]:
            first_line[k] = ln["date"]
    today_iso = today.isoformat()
    for item in items.values():
        if item.get("type") != TYPE_TRANSFER:
            continue
        sign = -1 if item.get("account_id") == account_id else 1 if item.get("target_account_id") == account_id else 0
        if not sign:
            continue
        due = due_months(item)
        overrides = item.get("overrides") or {}
        for month in _months_between(start[:7], end[:7]):
            when = first_line.get((item["id"], month)) or f"{month}-01"
            if not (start < when <= end) or when > today_iso:
                continue
            if month in overrides:
                value, plan = overrides[month], False
            else:
                if not item_active(item, month) or (due is not None and int(month[5:7]) not in due):
                    continue
                value, plan = amount_valid(item, month), True
            if value:
                out.append({
                    "date": when, "amount": sign * value, "kind": "transfer_out" if sign < 0 else "transfer_in",
                    "label": item.get("name", ""), "plan": plan, "item_id": item["id"],
                })
    out.sort(key=lambda r: (r["date"], r["kind"]))
    return out


def _summary(moves: list[dict]) -> dict:
    s = {"income": 0, "expenses": 0, "transfers_in": 0, "transfers_out": 0, "planned": 0, "count": len(moves)}
    for mv in moves:
        if mv["kind"] == "income":
            s["income"] += mv["amount"]
        elif mv["kind"] == "expense":
            s["expenses"] -= mv["amount"]
        elif mv["kind"] == "transfer_in":
            s["transfers_in"] += mv["amount"]
        else:
            s["transfers_out"] -= mv["amount"]
        if mv["plan"]:
            s["planned"] += mv["amount"]
    s["net"] = s["income"] - s["expenses"] + s["transfers_in"] - s["transfers_out"]
    return s


def _by_month(moves: list[dict]) -> list[dict]:
    groups: dict[str, list[dict]] = defaultdict(list)
    for mv in moves:
        groups[mv["date"][:7]].append(mv)
    return [{"month": k, **_summary(v)} for k, v in sorted(groups.items())]


def reconcile(data: dict, balances: list[dict], today: date, lines: list[dict] | None = None) -> list[dict]:
    """Je Konto mit eingetragenen Ständen: Zeiträume zwischen zwei Ständen mit Abweichung und Monatsübersicht,
    dazu der errechnete Stand heute ab dem letzten eingetragenen."""
    per_account: dict[int, list[dict]] = defaultdict(list)
    for b in balances:
        per_account[b["account_id"]].append(b)
    today_iso = today.isoformat()
    out = []
    for acc, points in per_account.items():
        points.sort(key=lambda b: b["date"])
        periods = []
        for p0, p1 in zip(points, points[1:]):
            moves = movements(data, acc, p0["date"], p1["date"], today, lines)
            summ = _summary(moves)
            expected = p0["amount"] + summ["net"]
            periods.append({
                "from": p0["date"], "to": p1["date"], "start": p0["amount"], "end": p1["amount"],
                "expected": expected, "diff": p1["amount"] - expected, **summ, "months": _by_month(moves),
            })
        last = points[-1]
        now = None
        if last["date"] < today_iso:
            moves = movements(data, acc, last["date"], today_iso, today, lines)
            summ = _summary(moves)
            now = {"from": last["date"], "to": today_iso, "start": last["amount"], "expected": last["amount"] + summ["net"],
                   **summ, "months": _by_month(moves)}
        out.append({"account_id": acc, "balances": points, "periods": periods, "now": now})
    return out


__all__ = ["movements", "reconcile"]
