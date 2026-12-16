"""Amazon-Bestellverlauf mit Kontobuchungen verknüpfen (reine Funktionen, ohne Home Assistant).

Amazon bucht je Lieferung ab, manchmal je Bestellung. Eine Lieferung passt zu einer Buchung, wenn die
Bestellnummer im Verwendungszweck steht (sicher) oder Betrag gleich und Datum nah ist (Händler Amazon).
Es wird nie eine Buchung angelegt: nur vorhandene Buchungen bekommen die Artikel in die Notiz.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any

from .analysis import TYPE_EXPENSE
from .merchant import merchant

ORDER_RE = re.compile(r"\b\d{3}-\d{7}-\d{7}\b")
BEFORE_DAYS = 2   # Abbuchung frühestens kurz vor dem Versand
AFTER_DAYS = 12   # spätestens so lange nach Versand (Lastschrift, Wochenende)


def _days(a: str, b: str) -> int:
    return (date.fromisoformat(b[:10]) - date.fromisoformat(a[:10])).days


def compose_note(shipment: dict, old: str = "") -> str:
    names = [re.sub(r"\s+", " ", str(i.get("name") or "")).strip() for i in shipment.get("items") or []]
    names = [n if len(n) <= 70 else n[:68].rstrip() + "…" for n in names if n]
    text = "Amazon: " + "; ".join(names) if names else "Amazon"
    order = shipment.get("order_id") or ""
    tail = f" · Bestellung {order}" if order else ""
    old = str(old or "").strip()
    if old and not (order and order in old) and not re.fullmatch(r"[\w\s.\-*/]*amazon[\w\s.\-*/]*", old, re.IGNORECASE):
        tail += f" · {old}"
    room = 300 - len(tail)
    if len(text) > room:
        text = text[: max(room - 1, 10)].rstrip() + "…"
    return (text + tail)[:300]


def match(shipments: list[dict], data: dict, linked: list[dict]) -> dict:
    """Vorschläge: {matches: [{key, order_id, date, amount, items, tx_id, tx, confidence, reason, note}],
    unmatched: [...], already: n}."""
    used_keys = {link["key"] for link in linked}
    used_tx = {link["tx_id"] for link in linked}
    txs = [
        t for t in data.get("transactions", [])
        if t.get("type") == TYPE_EXPENSE and t.get("amount", 0) > 0 and t["id"] not in used_tx
    ]
    amazon = [t for t in txs if merchant(t.get("counterparty"), t.get("note"))["name"] == "Amazon"]
    by_order: dict[str, list[dict]] = {}
    for t in txs:
        for oid in ORDER_RE.findall(f"{t.get('counterparty') or ''} {t.get('note') or ''}"):
            by_order.setdefault(oid, []).append(t)

    pending = []
    already = 0
    for sh in shipments:
        if sh.get("key") in used_keys:
            already += 1
        else:
            pending.append(sh)

    taken: set[int] = set()
    found: dict[str, tuple[dict, float, str]] = {}

    def near(sh: dict, t: dict) -> bool:
        # Abbuchung zwischen Bestellung (kurz davor) und einige Tage nach dem Versand
        ordered = sh.get("date") or sh.get("ship_date")
        shipped = sh.get("ship_date") or ordered
        return _days(ordered, t["date"]) >= -BEFORE_DAYS and _days(shipped, t["date"]) <= AFTER_DAYS

    # 1. Bestellnummer im Verwendungszweck und gleicher Betrag
    for sh in pending:
        for t in by_order.get(sh.get("order_id") or "", []):
            if t["id"] not in taken and t["amount"] == sh["amount"]:
                found[sh["key"]] = (t, 1.0, "Bestellnummer und Betrag")
                taken.add(t["id"])
                break
    # 2. Amazon-Buchung mit gleichem Betrag in der Nähe des Versands (eindeutig = wahrscheinlich)
    for sh in pending:
        if sh["key"] in found:
            continue
        cands = [t for t in amazon if t["id"] not in taken and t["amount"] == sh["amount"] and near(sh, t)]
        if not cands:
            continue
        start = sh.get("ship_date") or sh.get("date")
        cands.sort(key=lambda t: (abs(_days(start, t["date"])), t["id"]))
        conf = 0.85 if len(cands) == 1 else 0.55
        found[sh["key"]] = (cands[0], conf, "Betrag und Datum" + ("" if len(cands) == 1 else f" ({len(cands)} passende Buchungen)"))
        taken.add(cands[0]["id"])
    # 3. ganze Bestellung in einer Abbuchung (mehrere Lieferungen, eine Buchung)
    orders: dict[str, list[dict]] = {}
    for sh in pending:
        if sh["key"] not in found and sh.get("order_id"):
            orders.setdefault(sh["order_id"], []).append(sh)
    combined = []
    for oid, group in orders.items():
        if len(group) < 2:
            continue
        total = sum(s["amount"] for s in group)
        first = min(group, key=lambda s: s.get("ship_date") or s.get("date") or "")
        pool = [t for t in by_order.get(oid, []) + amazon if t["id"] not in taken and t["amount"] == total]
        pool = [t for t in pool if oid in f"{t.get('note') or ''}" or near(first, t)]
        if not pool:
            continue
        t = pool[0]
        taken.add(t["id"])
        merged = {
            "key": "+".join(sorted(s["key"] for s in group)), "order_id": oid, "date": first.get("date"),
            "ship_date": first.get("ship_date"), "amount": total, "items": [i for s in group for i in s.get("items") or []],
        }
        combined.append((merged, group, t, 1.0 if oid in (t.get("note") or "") else 0.8))

    def brief(t: dict) -> dict:
        return {k: t.get(k) for k in ("id", "date", "amount", "counterparty", "note", "item_id", "category_id", "account_id")}

    matches = []
    for sh in pending:
        if sh["key"] in found:
            t, conf, why = found[sh["key"]]
            matches.append({**_public(sh), "tx_id": t["id"], "tx": brief(t), "confidence": conf, "reason": why,
                            "note": compose_note(sh, t.get("note"))})
    merged_keys = set()
    for merged, group, t, conf in combined:
        merged_keys |= {s["key"] for s in group}
        matches.append({**_public(merged), "tx_id": t["id"], "tx": brief(t), "confidence": conf,
                        "reason": f"ganze Bestellung ({len(group)} Lieferungen)", "note": compose_note(merged, t.get("note"))})
    unmatched = [_public(sh) for sh in pending if sh["key"] not in found and sh["key"] not in merged_keys]
    matches.sort(key=lambda m: m["tx"]["date"], reverse=True)
    unmatched.sort(key=lambda m: m.get("ship_date") or m.get("date") or "", reverse=True)
    return {"matches": matches, "unmatched": unmatched, "already": already}


def _public(sh: dict) -> dict:
    return {
        "key": str(sh.get("key")), "order_id": str(sh.get("order_id") or ""), "date": sh.get("date"),
        "ship_date": sh.get("ship_date"), "amount": int(sh.get("amount") or 0),
        "items": [{"name": str(i.get("name") or "")[:200], "qty": i.get("qty") or 1} for i in sh.get("items") or []][:30],
    }


def validate(shipments: Any) -> list[dict]:
    if not isinstance(shipments, list):
        raise ValueError("shipments: Liste erwartet")
    out = []
    for sh in shipments[:5000]:
        if not isinstance(sh, dict) or not sh.get("key") or not isinstance(sh.get("amount"), int) or sh["amount"] <= 0:
            continue
        d = str(sh.get("ship_date") or sh.get("date") or "")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", d[:10]):
            continue
        out.append({**sh, "date": str(sh.get("date") or d)[:10], "ship_date": str(sh.get("ship_date") or d)[:10]})
    return out


__all__ = ["compose_note", "match", "validate"]
