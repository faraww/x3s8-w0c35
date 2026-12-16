"""Zuordnungsvorschläge für Kontobuchungen (reine Funktionen, ohne Home Assistant).

Reihenfolge: eigene Umbuchung (IBAN, mit passendem Umbuchungs-Posten als Ist-Wert) → Regel → frühere Buchung derselben Gegenpartei
→ Postenname in Gegenpartei oder Verwendungszweck. Nichts davon schreibt; der Import
übernimmt nur, was im Panel freigegeben wurde.
"""

from __future__ import annotations

import re
from typing import Any

from .analysis import (
    KIND_VARIABLE, TYPE_EXPENSE, TYPE_INCOME, TYPE_TRANSFER, amount_valid, due_months,
)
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


def suggest(rows: list[dict], data: dict, rules: list[dict]) -> list[dict]:
    """Vorschlag je Zeile: {source, action, item_id, category_id, person_id, tax, reason, plan_amount}."""
    items = data.get("items", [])
    item_by_id = {i["id"]: i for i in items}
    accounts = data.get("accounts", [])
    own_ibans = {_iban(a.get("iban")): a for a in accounts if a.get("iban")}
    sorted_rules = sorted(rules, key=lambda r: -len(r["pattern"]))

    # Gegenpartei -> letzte Zuordnung (neueste Buchung gewinnt)
    history: dict[str, dict] = {}
    refunds: dict[str, dict] = {}  # Gegenpartei -> letzte Gutschrift (negative Ausgabe)
    for tx in sorted(data.get("transactions", []), key=lambda t: (t["date"], t["id"])):
        key = rule_pattern(tx.get("counterparty"))
        if key and (tx.get("item_id") or tx.get("category_id")):
            history[key] = tx
            if tx.get("type") == TYPE_EXPENSE and tx.get("amount", 0) < 0:
                refunds[key] = tx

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
        cp = rule_pattern(row.get("counterparty"))
        text = f"{_norm_text(row.get('counterparty'))} {_norm_text(row.get('note'))}"
        out: dict[str, Any] = {
            "source": None, "action": "import", "item_id": None, "category_id": None,
            "person_id": None, "tax": None, "reason": "", "plan_amount": None,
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
            result.append(out)
            continue

        rule = next((r for r in sorted_rules if cp and _contains_word(cp, r["pattern"])), None)
        if rule is not None:
            item = item_by_id.get(rule["item_id"])
            if item is not None and item.get("type") == TYPE_TRANSFER:
                if row.get("account_id") in (item.get("account_id"), item.get("target_account_id")):
                    out.update(source="rule", action="transfer", item_id=item["id"],
                               reason=f"Regel „{rule['pattern']}“: Umbuchung")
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
        if out["source"] is None and tx_type == TYPE_INCOME and cp in refunds:
            prev = refunds[cp]
            out.update(
                source="history", category_id=prev.get("category_id"), person_id=prev.get("person_id"),
                refund=True, reason=f"Gutschrift wie zuletzt am {prev['date'][8:10]}.{prev['date'][5:7]}.",
            )
        if out["source"] is None and cp in history:
            prev = history[cp]
            item = item_by_id.get(prev.get("item_id"))
            if prev.get("type") == tx_type:
                usable = item is not None and item.get("active", True)
                out.update(
                    source="history", item_id=item["id"] if usable else None,
                    category_id=prev.get("category_id"), person_id=prev.get("person_id"),
                    tax=prev.get("tax"), reason=f"wie zuletzt am {prev['date'][8:10]}.{prev['date'][5:7]}.",
                )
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
                    person_id=pick.get("person_id"), reason=f"Name „{pick['name']}“",
                )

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


__all__ = ["suggest", "TYPE_INCOME"]
