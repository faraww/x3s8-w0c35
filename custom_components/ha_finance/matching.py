"""Zuordnungsvorschläge für Kontobuchungen (reine Funktionen, ohne Home Assistant).

Reihenfolge: eigene Umbuchung (IBAN, mit passendem Umbuchungs-Posten als Ist-Wert) → Regel → frühere Zuordnungen
(gleicher Vertrag über Gläubiger-ID und Mandat, sonst gleicher Händler; die häufigste Zuordnung gewinnt) → Postenname
in Gegenpartei oder Verwendungszweck → ähnlicher Händler. Jeder Vorschlag trägt eine Sicherheit (confidence 0..1).
Nichts davon schreibt; der Import übernimmt nur, was im Panel freigegeben wurde.
"""

from __future__ import annotations

import re
from typing import Any

from .analysis import (
    KIND_VARIABLE, TYPE_EXPENSE, TYPE_INCOME, TYPE_TRANSFER, amount_valid, due_months,
)
from .merchant import merchant
from .storage import _norm_text, rule_pattern

MIN_NAME = 4  # kürzere Postennamen ("Gas") nur als ganzes Wort mit Mindestlänge 3
PLAN_TOLERANCE = 0.01  # Abweichung vom Planbetrag, ab der ein Hinweis kommt (mind. 1 €)


def _iban(text: Any) -> str:
    return re.sub(r"\s+", "", str(text or "")).upper()


def _display(name: str) -> str:
    text = re.sub(r"\([^)]*\)", " ", name)
    text = re.sub(r"(?<![\w])ca\.?(?![\w])", " ", text, flags=re.IGNORECASE)
    return _norm_text(text)


def _contains_word(haystack: str, needle: str) -> bool:
    return bool(needle) and re.search(rf"(?<!\w){re.escape(needle)}(?!\w)", haystack) is not None


# Wörter, die keinen Händler kennzeichnen (für den Vergleich ähnlicher Händler)
_GENERIC = {
    "markt", "station", "filiale", "online", "shop", "store", "service", "services", "zahlung", "europe", "deutschland",
    "germany", "gmbh", "group", "handel", "center", "filialen", "station", "tankstelle", "bezahlung", "einkauf",
}


def keys_of(tx: dict) -> dict:
    """Vergleichsschlüssel einer Buchung: Vertrag (Gläubiger-ID + Mandat), Gläubiger, Händler, Gegenpartei."""
    m = merchant(tx.get("counterparty"), tx.get("note"))
    keys = {"merchant": m, "contract": None, "creditor": None, "mkey": rule_pattern(m["name"]), "cpkey": rule_pattern(tx.get("counterparty"))}
    if m["creditor_id"]:
        keys["creditor"] = f"cid:{m['creditor_id']}"
        if m["mandate"]:
            keys["contract"] = f"cid:{m['creditor_id']}:{m['mandate']}"
    return keys


def _tokens(key: str) -> set[str]:
    return {w for w in key.split() if len(w) >= 4 and w not in _GENERIC and not w.isdigit()}


def _label(conf: float) -> str:
    return "sicher" if conf >= 0.85 else "wahrscheinlich" if conf >= 0.6 else "unsicher"


def _ddmm(date: str) -> str:
    return f"{date[8:10]}.{date[5:7]}."


def _target(tx: dict) -> tuple:
    return (tx.get("item_id"), tx.get("category_id"), tx.get("person_id"))


def _pick(entries: list[dict]) -> tuple[dict, int, int, list[dict]]:
    """Häufigste Zuordnung (bei Gleichstand die neueste): (neueste Buchung dazu, Anzahl, gesamt, alle dazu)."""
    groups: dict[tuple, list[dict]] = {}
    for tx in entries:
        groups.setdefault(_target(tx), []).append(tx)
    best = max(groups.values(), key=lambda g: (len(g), max((t["date"], t["id"]) for t in g)))
    latest = max(best, key=lambda t: (t["date"], t["id"]))
    return latest, len(best), len(entries), best


def _history_confidence(kind: str, n: int, total: int, amount: int, same: list[dict]) -> float:
    if kind in ("contract", "creditor"):
        base = 0.97 if kind == "contract" else 0.9
    else:
        base = 0.65 if n == 1 else 0.8 if n == 2 else 0.9
    conf = base * (n / total)
    amounts = sorted(abs(t.get("amount", 0)) for t in same)
    if amounts and kind not in ("contract", "creditor"):
        mid = amounts[len(amounts) // 2]
        if mid and abs(abs(amount) - mid) <= max(100, mid * 0.1):
            conf += 0.05
    return round(min(conf, 0.99), 2)


def suggest(rows: list[dict], data: dict, rules: list[dict]) -> list[dict]:
    """Vorschlag je Zeile: {source, action, item_id, category_id, person_id, tax, reason, plan_amount, confidence,
    confidence_label, merchant, via, creditor_id, mandate, rule_pattern}."""
    items = data.get("items", [])
    item_by_id = {i["id"]: i for i in items}
    accounts = data.get("accounts", [])
    own_ibans = {_iban(a.get("iban")): a for a in accounts if a.get("iban")}
    sorted_rules = sorted(rules, key=lambda r: -len(r["pattern"]))

    # Lernen aus früheren Zuordnungen: Schlüssel -> zugeordnete Buchungen
    learned: dict[str, list[dict]] = {}
    by_token: dict[str, list[dict]] = {}
    for tx in sorted(data.get("transactions", []), key=lambda t: (t["date"], t["id"])):
        if not (tx.get("item_id") or tx.get("category_id")):
            continue
        k = keys_of(tx)
        names = {k["contract"], k["creditor"], k["mkey"]}
        if not k["merchant"]["via"]:
            names.add(k["cpkey"])
        for name in names - {None, ""}:
            learned.setdefault(name, []).append(tx)
        for tok in _tokens(k["mkey"]):
            by_token.setdefault(tok, []).append(tx)

    transfers = [i for i in items if i.get("active", True) and i.get("type") == TYPE_TRANSFER]
    candidates = []
    for item in items:
        if not item.get("active", True) or item.get("type") == TYPE_TRANSFER:
            continue
        name = _display(item.get("name", ""))
        if len(name) >= 3:
            candidates.append((name, item))
    candidates.sort(key=lambda c: -len(c[0]))

    result = []
    for row in rows:
        tx_type = row.get("type", TYPE_EXPENSE)
        keys = keys_of(row)
        cp = keys["cpkey"]
        mk = keys["mkey"]
        m = keys["merchant"]
        text = f"{_norm_text(row.get('counterparty'))} {_norm_text(row.get('note'))}"
        out: dict[str, Any] = {
            "source": None, "action": "import", "item_id": None, "category_id": None,
            "person_id": None, "tax": None, "reason": "", "plan_amount": None, "confidence": 0.0,
            "merchant": m["name"], "via": m["via"], "creditor_id": m["creditor_id"], "mandate": m["mandate"],
            "rule_pattern": m["name"] if len(mk) >= 3 else (row.get("counterparty") or ""),
        }

        own = own_ibans.get(_iban(row.get("counterparty_iban")))
        if own is not None and own.get("id") != row.get("account_id"):
            acc = row.get("account_id")
            pair = (acc, own["id"]) if tx_type == TYPE_EXPENSE else (own["id"], acc)
            plan = next((t for t in transfers if (t.get("account_id"), t.get("target_account_id")) == pair), None)
            if plan is not None:
                out.update(source="transfer", action="transfer", item_id=plan["id"],
                           reason=f"Umbuchung mit {own['name']}: „{plan['name']}“")
            else:
                out.update(source="transfer", action="skip", reason=f"Umbuchung mit {own['name']}")
            out.update(confidence=1.0, confidence_label="sicher")
            result.append(out)
            continue

        # Regeln gelten für den Händler; die Gegenpartei nur, wenn kein Zahlungsdienst dazwischen steht
        # (sonst träfe eine Regel „PayPal“ jeden Einkauf über PayPal)
        haystacks = [mk] if m["via"] else [mk, cp]
        rule = next((r for r in sorted_rules if any(h and _contains_word(h, r["pattern"]) for h in haystacks)), None)
        if rule is not None:
            item = item_by_id.get(rule["item_id"])
            if item is not None and item.get("type") == TYPE_TRANSFER:
                if row.get("account_id") in (item.get("account_id"), item.get("target_account_id")):
                    out.update(source="rule", action="transfer", item_id=item["id"],
                               reason=f"Regel „{rule['pattern']}“: Umbuchung", confidence=1.0, confidence_label="sicher")
                    result.append(out)
                    continue
            elif rule["action"] == "skip":
                out.update(source="rule", action="skip", reason=f"Regel „{rule['pattern']}“: überspringen")
            elif tx_type == TYPE_INCOME and item is None and rule["category_id"]:
                # Erstattung/Rückgabe: Gutschrift im Bereich, mindert die Ausgaben
                out.update(
                    source="rule", category_id=rule["category_id"], person_id=rule["person_id"], refund=True,
                    tax=rule["tax"], reason=f"Regel „{rule['pattern']}“: Gutschrift",
                )
            elif item is None or item.get("type") == tx_type:
                out.update(
                    source="rule", item_id=rule["item_id"] if item else None,
                    category_id=(item or {}).get("category_id") or rule["category_id"],
                    person_id=rule["person_id"] if rule["person_id"] is not None else (item or {}).get("person_id"),
                    tax=rule["tax"], reason=f"Regel „{rule['pattern']}“",
                )
        if out["source"] is not None:
            out["confidence"] = 1.0
        if out["source"] is None:
            for kind in ("contract", "creditor", "mkey", "cpkey"):
                name = keys[kind]
                if not name or (kind == "cpkey" and m["via"]) or name not in learned:
                    continue
                entries = learned[name]
                refunds = [t for t in entries if t.get("type") == TYPE_EXPENSE and t.get("amount", 0) < 0]
                same = [t for t in entries if t.get("type") == tx_type and not (tx_type == TYPE_EXPENSE and t.get("amount", 0) < 0)]
                if tx_type == TYPE_INCOME and refunds:
                    prev, n, total, group = _pick(refunds)
                    out.update(
                        source="history", category_id=prev.get("category_id"), person_id=prev.get("person_id"),
                        refund=True, reason=f"Gutschrift wie zuletzt am {_ddmm(prev['date'])}",
                        confidence=_history_confidence(kind, n, total, row.get("amount", 0), group),
                    )
                    break
                if not same:
                    continue
                prev, n, total, group = _pick(same)
                item = item_by_id.get(prev.get("item_id"))
                usable = item is not None and item.get("active", True)
                if kind == "contract":
                    why = f"gleicher Vertrag (Mandat {m['mandate']})"
                elif kind == "creditor":
                    why = "gleicher Gläubiger"
                else:
                    why = f"{n}× so zugeordnet" if n > 1 else "wie zuletzt"
                share = f" ({n} von {total})" if n < total else ""
                out.update(
                    source="history", item_id=item["id"] if usable else None,
                    category_id=prev.get("category_id"), person_id=prev.get("person_id"),
                    tax=prev.get("tax"), reason=f"{why}{share}, zuletzt am {_ddmm(prev['date'])}",
                    confidence=_history_confidence(kind, n, total, row.get("amount", 0), group),
                )
                break
        if out["source"] is None:
            matches = [
                it for name, it in candidates
                if it.get("type", TYPE_EXPENSE) == tx_type
                and (len(name) >= MIN_NAME or " " not in name) and _contains_word(text, name)
            ]
            if matches:
                best_len = len(_display(matches[0]["name"]))
                same = [m for m in matches if len(_display(m["name"])) == best_len]
                # gleichnamige Varianten (Personen): die des Kontos bevorzugen
                pick = next((m for m in same if m.get("account_id") == row.get("account_id")), same[0])
                out.update(
                    source="name", item_id=pick["id"], category_id=pick.get("category_id"),
                    person_id=pick.get("person_id"), reason=f"Name „{pick['name']}“", confidence=0.5,
                )
        if out["source"] is None and tx_type == TYPE_EXPENSE:
            # ähnlicher Händler: ein gemeinsames, kennzeichnendes Wort und überall dieselbe Zuordnung
            for tok in sorted(_tokens(mk), key=len, reverse=True):
                entries = [t for t in by_token.get(tok, []) if t.get("type") == TYPE_EXPENSE and t.get("amount", 0) >= 0]
                if not entries or len({_target(t) for t in entries}) != 1:
                    continue
                prev = entries[-1]
                item = item_by_id.get(prev.get("item_id"))
                usable = item is not None and item.get("active", True)
                out.update(
                    source="similar", item_id=item["id"] if usable else None, category_id=prev.get("category_id"),
                    person_id=prev.get("person_id"), tax=prev.get("tax"),
                    reason=f"ähnlich wie „{merchant(prev.get('counterparty'), prev.get('note'))['name']}“",
                    confidence=round(0.35 + 0.05 * min(len(entries), 3), 2),
                )
                break
        out["confidence_label"] = _label(out["confidence"]) if out["source"] else None

        item = item_by_id.get(out["item_id"])
        if item is not None and item.get("kind") != KIND_VARIABLE:
            plan = amount_valid(item, row["date"][:7])
            months = due_months(item)
            due = months is None or int(row["date"][5:7]) in months
            if plan and abs(plan - row["amount"]) > max(100, plan * PLAN_TOLERANCE):
                out["plan_amount"] = plan
                out["plan_due"] = due
        if out["tax"] is None and item is not None:
            out["tax_from_item"] = item.get("tax")
        result.append(out)
    return result


__all__ = ["suggest", "keys_of", "TYPE_INCOME"]
