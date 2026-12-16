"""Wiederkehrende Zahlungen ohne Posten erkennen (reine Funktionen, ohne Home Assistant).

Gleicher Vertrag (Gläubiger-ID + Mandat) oder gleicher Händler mit ähnlichem Betrag in regelmäßigem Abstand
(monatlich, alle 2/3/6 Monate, jährlich) ergibt einen Vorschlag für einen Posten (Abo, Vertrag). Buchungen, die
schon einem festen Posten zugeordnet sind, zählen nicht.
"""

from __future__ import annotations

from collections import Counter
from datetime import date
from statistics import median
from typing import Any

from .analysis import KIND_FIXED, TYPE_EXPENSE, TYPE_INCOME
from .matching import keys_of

# Rhythmus in Monaten -> erlaubter Abstand in Tagen
WINDOWS = {1: (24, 38), 2: (52, 70), 3: (82, 100), 6: (170, 195), 12: (350, 380)}
MIN_COUNT = {1: 3, 2: 3, 3: 3, 6: 2, 12: 2}


def _days(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def _add_months(day: str, months: int) -> str:
    d = date.fromisoformat(day)
    m = d.month - 1 + months
    y = d.year + m // 12
    m = m % 12 + 1
    return f"{y:04d}-{m:02d}-{min(d.day, 28):02d}"


def _clusters(txs: list[dict], tolerant: bool) -> list[list[dict]]:
    """Buchungen nach Betrag bündeln (ähnliche Beträge = derselbe Vertrag). Bei Verträgen (Mandat) alles zusammen."""
    if tolerant:
        return [txs]
    out: list[list[dict]] = []
    for tx in sorted(txs, key=lambda t: t["amount"]):
        if out:
            ref = median(t["amount"] for t in out[-1])
            if abs(tx["amount"] - ref) <= max(150, ref * 0.06):
                out[-1].append(tx)
                continue
        out.append([tx])
    return out


def _rhythm(dates: list[str]) -> tuple[int, float] | None:
    """(Monate, Anteil passender Abstände) für eine sortierte Datumsliste, sonst None."""
    gaps = [_days(a, b) for a, b in zip(dates, dates[1:])]
    if not gaps:
        return None
    mid = median(gaps)
    for months, (lo, hi) in WINDOWS.items():
        if lo <= mid <= hi:
            fit = sum(lo <= g <= hi for g in gaps) / len(gaps)
            return months, fit
    return None


def detect(data: dict, today: date, dismissed: set[str] | None = None) -> list[dict]:
    """Vorschläge: [{key, name, type, amount, interval, start_month, count, first, last, next, account_id,
    category_id, person_id, tx_ids, via, creditor_id, mandate, assigned_item_id}]."""
    dismissed = dismissed or set()
    items = {i["id"]: i for i in data.get("items", [])}
    groups: dict[str, list[dict]] = {}
    info: dict[str, dict] = {}
    for tx in data.get("transactions", []):
        if tx.get("type") not in (TYPE_EXPENSE, TYPE_INCOME) or tx.get("amount", 0) <= 0:
            continue
        item = items.get(tx.get("item_id"))
        if item is not None and item.get("kind", KIND_FIXED) == KIND_FIXED:
            continue  # schon ein fester Posten
        k = keys_of(tx)
        key = k["contract"] or (f"m:{k['mkey']}" if len(k["mkey"]) >= 3 else None)
        if not key:
            continue
        key = f"{tx['type']}|{key}"
        groups.setdefault(key, []).append(tx)
        info.setdefault(key, {"merchant": k["merchant"], "contract": bool(k["contract"])})

    today_iso = today.isoformat()
    out = []
    for key, txs in groups.items():
        meta = info[key]
        for cluster in _clusters(txs, meta["contract"]):
            # mehrere Buchungen am selben Tag (Teilzahlungen): nur eine zählt für den Rhythmus
            by_day: dict[str, dict] = {}
            for tx in sorted(cluster, key=lambda t: (t["date"], t["id"])):
                by_day.setdefault(tx["date"], tx)
            dates = sorted(by_day)
            found = _rhythm(dates)
            if not found:
                continue
            months, fit = found
            if len(dates) < MIN_COUNT[months] or fit < 0.75:
                continue
            last = dates[-1]
            nxt = _add_months(last, months)
            # noch aktiv: nächste Fälligkeit nicht länger als einen halben Rhythmus (mind. 20 Tage) überfällig
            if _days(nxt, today_iso) > max(20, months * 15):
                continue
            latest = by_day[last]
            amount = latest["amount"]
            ident = f"{key}|{months}" + ("" if meta["contract"] else f"|{round(median(t['amount'] for t in cluster) / 100)}")
            if ident in dismissed:
                continue
            common = lambda field: (Counter(t.get(field) for t in cluster if t.get(field) is not None).most_common(1) or [(None, 0)])[0][0]  # noqa: E731
            m = meta["merchant"]
            out.append({
                "key": ident,
                "name": m["name"],
                "type": latest["type"],
                "amount": amount,
                "amounts_vary": len({t["amount"] for t in cluster}) > 1,
                "interval": months,
                "start_month": int(last[5:7]) if months > 1 else None,
                "count": len(dates),
                "first": dates[0],
                "last": last,
                "next": nxt,
                "account_id": common("account_id"),
                "category_id": common("category_id"),
                "person_id": common("person_id"),
                "assigned_item_id": common("item_id"),
                "tx_ids": sorted(t["id"] for t in cluster),
                "via": m["via"],
                "creditor_id": m["creditor_id"],
                "mandate": m["mandate"] if meta["contract"] else None,
            })
    out.sort(key=lambda r: (-r["amount"] * 12 // r["interval"], r["name"]))
    return out


__all__ = ["detect"]
