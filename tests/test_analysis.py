"""Tests der Auswertungslogik (ohne Home Assistant)."""

from __future__ import annotations

from datetime import date

import pytest

from custom_components.ha_finance import analysis as A


def item(**kw):
    base = {
        "id": 1, "name": "Posten", "type": "expense", "kind": "fixed", "category_id": 1,
        "person_id": None, "account_id": 1, "target_account_id": None, "interval": 1,
        "start_month": None, "months": [], "begin": None, "end": None, "active": True,
        "amounts": [["2025-01", 10000]], "overrides": {},
    }
    base.update(kw)
    return base


def data(items, transactions=(), categories=None, accounts=None):
    return {
        "categories": categories or [{"id": 1, "name": "Wohnen", "color": "#000000", "sort": 0},
                                     {"id": 2, "name": "Auto", "color": "#111111", "sort": 1}],
        "accounts": accounts or [{"id": 1, "name": "Gemeinsam", "kind": "shared", "sort": 0},
                                 {"id": 2, "name": "Privat", "kind": "private", "sort": 1}],
        "items": list(items),
        "transactions": list(transactions),
    }


TODAY = date(2026, 6, 15)


def test_monthly_item_due_and_spread_equal():
    d = data([item()])
    for mode in (A.MODE_DUE, A.MODE_SPREAD):
        res = A.analyse(d, 2026, mode, TODAY)
        assert res["totals"]["months"] == [10000] * 12
        assert res["totals"]["expenses_year"] == 120000
        assert res["totals"]["expenses_so_far"] == 60000


def test_yearly_item_due_month_and_spread():
    d = data([item(interval=12, start_month=3, amounts=[["2025-01", 120000]])])
    due = A.analyse(d, 2026, A.MODE_DUE, TODAY)["totals"]["months"]
    assert due[2] == 120000 and sum(due) == 120000 and due[0] == 0
    spread = A.analyse(d, 2026, A.MODE_SPREAD, TODAY)["totals"]["months"]
    assert spread == [10000] * 12


def test_unknown_due_month_is_spread_in_due_mode():
    d = data([item(interval=12, start_month=None, amounts=[["2025-01", 120000]])])
    res = A.analyse(d, 2026, A.MODE_DUE, TODAY)
    assert res["totals"]["months"] == [10000] * 12
    assert res["hints"]["due_unknown"] == [1]


def test_quarterly_due_months():
    it = item(interval=3, start_month=2)
    assert A.due_months(it) == {2, 5, 8, 11}


def test_free_months():
    it = item(interval=0, months=[1, 7], amounts=[["2025-01", 5000]])
    res = A.analyse(data([it]), 2026, A.MODE_DUE, TODAY)
    assert res["totals"]["months"][0] == 5000 and res["totals"]["months"][6] == 5000
    assert res["totals"]["expenses_year"] == 10000
    spread = A.analyse(data([it]), 2026, A.MODE_SPREAD, TODAY)["totals"]["months"]
    assert spread[3] == pytest.approx(10000 / 12)


def test_amount_history_valid_from():
    it = item(amounts=[["2025-01", 13100], ["2026-07", 14500]])
    months = A.analyse(data([it]), 2026, A.MODE_DUE, TODAY)["totals"]["months"]
    assert months[:6] == [13100] * 6 and months[6:] == [14500] * 6


def test_begin_end_limit_months():
    it = item(begin="2026-03", end="2026-05")
    months = A.analyse(data([it]), 2026, A.MODE_DUE, TODAY)["totals"]["months"]
    assert months == [0, 0, 10000, 10000, 10000] + [0] * 7


def test_override_due_and_spread():
    it = item(interval=12, start_month=1, amounts=[["2025-01", 120000]], overrides={"2026-01": 150000})
    due = A.analyse(data([it]), 2026, A.MODE_DUE, TODAY)
    assert due["totals"]["months"][0] == 150000
    spread = A.analyse(data([it]), 2026, A.MODE_SPREAD, TODAY)
    # Umlage 10.000/Monat, Differenz 30.000 im Januar
    assert spread["totals"]["months"][0] == 40000
    assert spread["totals"]["expenses_year"] == due["totals"]["expenses_year"] == 150000


def test_variable_item_actuals():
    it = item(kind="variable", amounts=[["2025-01", 9000]])
    txs = [
        {"id": 1, "date": "2026-03-10", "amount": 7000, "type": "expense", "item_id": 1, "category_id": 2},
        {"id": 2, "date": "2026-06-02", "amount": 3000, "type": "expense", "item_id": 1, "category_id": 2},
        {"id": 3, "date": "2026-06-20", "amount": 8000, "type": "expense", "item_id": 1, "category_id": 2},
    ]
    res = A.analyse(data([it], txs), 2026, A.MODE_DUE, TODAY)
    months = res["totals"]["months"]
    assert months[2] == 7000  # vergangener Monat: Ist ersetzt Schätzung
    assert months[5] == 11000  # laufender Monat: max(Ist 11.000, Schätzung 9.000)
    assert months[4] == 9000  # ohne Ist: Schätzung
    cat = next(c for c in res["categories"] if c["id"] == 1)
    assert cat["items"][0]["sources"][2] == "actual"


def test_current_month_keeps_estimate_when_actual_lower():
    it = item(kind="variable", amounts=[["2025-01", 9000]])
    txs = [{"id": 1, "date": "2026-06-02", "amount": 3000, "type": "expense", "item_id": 1}]
    months = A.analyse(data([it], txs), 2026, A.MODE_DUE, TODAY)["totals"]["months"]
    assert months[5] == 9000


def test_single_transactions_and_income():
    txs = [
        {"id": 1, "date": "2026-02-01", "amount": 2500, "type": "expense", "category_id": 2, "account_id": 1},
        {"id": 2, "date": "2026-02-01", "amount": 50000, "type": "income", "category_id": None, "account_id": 2},
        {"id": 3, "date": "2025-02-01", "amount": 999, "type": "expense", "category_id": 2},
    ]
    res = A.analyse(data([], txs), 2026, A.MODE_DUE, TODAY)
    auto = next(c for c in res["categories"] if c["id"] == 2)
    assert auto["singles"]["total"] == 2500 and auto["singles"]["count"] == 1
    assert auto["prev_total"] == 999
    assert res["totals"]["income_year"] == 50000
    assert res["totals"]["expenses_year"] == 2500


def test_person_and_account_filter():
    items = [
        item(id=1, person_id=None, account_id=1),
        item(id=2, person_id=7, account_id=2, amounts=[["2025-01", 500]]),
    ]
    d = data(items)
    assert A.analyse(d, 2026, A.MODE_DUE, TODAY, person=A.FAMILY)["totals"]["expenses_year"] == 120000
    assert A.analyse(d, 2026, A.MODE_DUE, TODAY, person=7)["totals"]["expenses_year"] == 6000
    assert A.analyse(d, 2026, A.MODE_DUE, TODAY, account=2)["totals"]["expenses_year"] == 6000


def test_account_balance_with_transfers():
    items = [
        item(id=1, account_id=1, amounts=[["2025-01", 400000]]),
        item(id=2, type="income", category_id=None, account_id=2, amounts=[["2025-01", 300000]]),
        item(id=3, type="transfer", category_id=None, account_id=2, target_account_id=1, amounts=[["2025-01", 150000]]),
    ]
    res = A.analyse(data(items), 2026, A.MODE_SPREAD, TODAY)
    acc = {a["id"]: a for a in res["accounts"]}
    assert acc[1]["balance"] == pytest.approx(150000 - 400000)
    assert acc[2]["balance"] == pytest.approx(300000 - 150000)
    assert res["totals"]["expenses_year"] == 400000 * 12  # Umbuchungen zählen nicht als Ausgabe


def test_elapsed_months():
    assert A.elapsed_months(2025, TODAY) == 12
    assert A.elapsed_months(2026, TODAY) == 6
    assert A.elapsed_months(2027, TODAY) == 0


def test_prev_year_and_inactive():
    it = item(begin="2026-01")
    res = A.analyse(data([it, item(id=2, active=False)]), 2026, A.MODE_DUE, TODAY)
    assert res["totals"]["prev_expenses_year"] == 0
    assert res["totals"]["expenses_year"] == 120000


def test_summary_keys():
    s = A.summary(data([item()]), TODAY)
    assert s["month_due"] == 10000
    assert s["year_expected"] == 120000
    assert s["fixed_month"] == 10000
    assert s["categories_year"] == {"Wohnen": 120000}
