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


# --------------------------------------------------------------------------
# Istwerte ersetzen Planwerte (Kontodaten), Prognose für variable Posten

def tx(id_, date_, amount, item_id=None, category_id=1):
    return {"id": id_, "date": date_, "amount": amount, "type": "expense", "item_id": item_id, "category_id": category_id}


def test_fixed_monthly_actual_replaces_plan_only_in_its_month():
    it = item(amounts=[["2025-01", 13100]])
    res = A.analyse(data([it], [tx(1, "2026-03-05", 14500, 1)]), 2026, A.MODE_DUE, TODAY)
    months = res["totals"]["months"]
    assert months[2] == 14500 and months[1] == 13100 and months[3] == 13100
    assert res["categories"][0]["items"][0]["sources"][2] == "actual"


def test_fixed_yearly_actual_covers_the_year_without_double_counting():
    it = item(interval=12, start_month=None, amounts=[["2025-01", 42000]])  # Fälligkeit offen
    d = data([it], [tx(1, "2026-03-10", 43800, 1)])
    due = A.analyse(d, 2026, A.MODE_DUE, TODAY)
    assert due["totals"]["months"][2] == 43800
    assert due["totals"]["expenses_year"] == 43800
    assert due["categories"][0]["items"][0]["sources"][0] == "covered"
    spread = A.analyse(d, 2026, A.MODE_SPREAD, TODAY)
    assert spread["totals"]["months"] == [pytest.approx(3650)] * 12
    # Vorjahr ohne Istwert: weiter der Tabellenwert
    assert A.analyse(d, 2025, A.MODE_DUE, TODAY)["totals"]["expenses_year"] == pytest.approx(42000)


def test_quarterly_period_across_year_boundary():
    it = item(interval=3, start_month=11, amounts=[["2025-01", 9000]])  # Nov, Feb, Mai, Aug
    assert A.period_months(it, 2026, 1) == ["2025-11", "2025-12", "2026-01"]
    d = data([it], [tx(1, "2025-12-02", 9100, 1)])
    months = A.analyse(d, 2026, A.MODE_DUE, TODAY)["totals"]["months"]
    assert months[0] == 0  # Januar gehört zum schon bezahlten Quartal Nov–Jan
    assert months[1] == 9000  # Februar: nächste Fälligkeit, noch Plan


def test_variable_forecast_shrinks_from_estimate_to_actuals():
    it = item(kind="variable", amounts=[["2025-01", 50000]])  # Schätzung 500 €
    acts = {"2026-01": 40000, "2026-02": 42000, "2026-03": 38000, "2026-04": 41000}
    f = A.forecast_item(it, acts, TODAY)
    assert f["months"] == 4 and f["actual_avg"] == pytest.approx(40250)
    assert f["forecast"] == pytest.approx((161000 + 2 * 50000) / 6)
    assert f["low"] < f["forecast"] < f["high"]
    assert A.forecast_item(it, {}, TODAY)["forecast"] == 50000  # ohne Daten = Schätzung
    # laufender Monat zählt nicht in die Prognose
    assert A.forecast_item(it, {"2026-06": 99999}, TODAY)["months"] == 0


def test_variable_months_actual_past_forecast_future():
    it = item(kind="variable", amounts=[["2025-01", 50000]])
    txs = [tx(i, f"2026-0{m}-10", 40000, 1) for i, m in enumerate((1, 2, 3, 4), 1)]
    txs.append(tx(9, "2026-06-03", 10000, 1))  # laufender Monat, wenig bisher
    res = A.analyse(data([it], txs), 2026, A.MODE_DUE, TODAY)
    months = res["totals"]["months"]
    fc = (160000 + 100000) / 6
    assert months[0] == 40000  # Ist
    assert months[4] == 50000  # Mai ohne Ist: Tabellenwert
    assert months[5] == pytest.approx(fc)  # Juni: max(Ist, Prognose)
    assert months[6] == pytest.approx(fc)  # Zukunft: Prognose
    assert res["categories"][0]["items"][0]["sources"][6] == "forecast"


def test_trend_and_forecast_summary():
    it = item(kind="variable", amounts=[["2025-01", 30000]])
    vals = [30000, 30000, 30000, 40000, 40000, 40000]
    txs = [tx(i, f"2025-{m:02d}-10", v, 1) for i, (m, v) in enumerate(zip(range(7, 13), vals, strict=True), 1)]
    txs.append(tx(20, "2025-12-20", 5000, None, 2))  # Einzelausgabe ohne Posten
    f = A.forecast(data([it, item(id=2, amounts=[["2025-01", 100000]])], txs), date(2026, 1, 15), months=2)
    row = f["items"][0]
    assert row["trend"] == "up" and row["months"] == 6
    assert row["suggested_amount"] == round(row["forecast"])
    assert f["singles_avg"] == pytest.approx(5000 / 6)
    assert [m["key"] for m in f["months"]] == ["2026-02", "2026-03"]
    assert f["months"][0]["fixed"] == 100000
    assert f["months"][0]["total"] == pytest.approx(100000 + row["forecast"] + 5000 / 6)


def test_monthly_payment_shifted_across_month_end_is_not_counted_twice():
    it = item(id=1, amounts=[["2025-01", 16500]])
    txs = [tx(i, d, 16500, item_id=1) for i, d in enumerate(
        ["2026-01-30", "2026-02-27", "2026-03-31", "2026-05-04", "2026-05-29", "2026-06-30"], 1)]
    res = A.analyse(data([it], txs), 2026, A.MODE_DUE, date(2026, 7, 15))
    months = res["categories"][0]["items"][0]["months"]
    assert months[3] == 0  # April: Zahlung kam am 4. Mai
    assert sum(months[:6]) == 6 * 16500


def test_cash_paid_items_reduce_withdrawals():
    data_ = data(
        [item(id=1, name="Bargeld", kind="cash", amounts=[["2025-01", 30000]], account_id=1),
         item(id=2, name="Putzhilfe", amounts=[["2025-01", 32000]], account_id=9)],
        [tx(1, "2026-01-05", 50000, item_id=1), tx(2, "2026-02-05", 20000, item_id=1),
         tx(3, "2026-03-05", 50000, item_id=1)],
        accounts=[{"id": 1, "name": "Giro", "kind": "shared"}, {"id": 9, "name": "Bargeld", "kind": "cash"}],
    )
    res = A.analyse(data_, 2026, A.MODE_DUE, date(2026, 4, 15))
    cash = {r["id"]: r for c in res["categories"] for r in c["items"]}[1]["months"]
    assert cash[0] == 50000 - 32000  # Januar: 500 abgehoben, 320 bar bezahlt
    assert cash[1] == 0  # Februar: 200 abgehoben, 320 bar -> 120 trägt in den März
    assert cash[2] == 50000 - 32000 - 12000
    assert sum(res["totals"]["months"][:3]) == 120000  # genau die Abhebungen, nichts doppelt


def test_basis_actual_shows_only_bookings():
    it_fixed = item(id=1, amounts=[["2025-01", 10000]])
    it_var = item(id=2, kind="variable", amounts=[["2025-01", 5000]])
    txs = [tx(1, "2026-02-03", 9900, item_id=1), tx(2, "2026-03-04", 4200, item_id=2), tx(3, "2026-03-05", 700)]
    res = A.analyse(data([it_fixed, it_var], txs), 2026, A.MODE_SPREAD, date(2026, 4, 15), basis=A.BASIS_ACTUAL)
    assert res["totals"]["months"][:5] == [0, 9900, 4900, 0, 0]
    assert res["totals"]["expenses_year"] == 14800


def imp(id_, date_, amount, item_id=None, category_id=2, account_id=1):
    return {**tx(id_, date_, amount, item_id, category_id), "source": "import", "account_id": account_id}


def test_variable_item_is_zero_in_imported_month_without_booking():
    it = item(kind="variable", amounts=[["2025-01", 9000]])
    txs = [imp(1, "2026-02-10", 7000, 1), imp(2, "2026-03-05", 500)]  # März: Auszug da, kein Kauf
    res = A.analyse(data([it], txs), 2026, A.MODE_DUE, TODAY)
    row = next(c for c in res["categories"] if c["id"] == 1)["items"][0]
    assert row["months"][1] == 7000
    assert row["months"][2] == 0 and row["sources"][2] == "none"
    assert row["months"][3] == 9000  # April: kein Auszug -> Schätzung
    # anderes Konto importiert zählt nicht
    other = A.analyse(data([it], [imp(3, "2026-03-05", 500, account_id=2)]), 2026, A.MODE_DUE, TODAY)
    assert other["categories"][0]["items"][0]["months"][2] == 9000


def test_hint_never_booked():
    fixed = item(id=1)
    yearly = item(id=2, interval=12, start_month=11)
    booked = item(id=3)
    txs = [imp(1, "2026-03-05", 500), imp(2, "2026-04-01", 10000, 3)]
    hints = A.analyse(data([fixed, yearly, booked], txs), 2026, A.MODE_DUE, TODAY)["hints"]
    assert hints["never_booked"] == [1]
    assert A.analyse(data([fixed], []), 2026, A.MODE_DUE, TODAY)["hints"]["never_booked"] == []


def test_monthly_fixed_only_monthly_items_with_last_booking():
    monthly = item(id=1, amounts=[["2025-01", 10000]])
    yearly = item(id=2, interval=12, start_month=3)
    variable = item(id=3, kind="variable")
    salary = item(id=4, type="income", amounts=[["2025-01", 300000]])
    txs = [tx(1, "2026-04-03", 10500, 1), tx(2, "2026-05-03", 11000, 1), tx(3, "2026-05-30", 11000, 1)]
    res = A.analyse(data([monthly, yearly, variable, salary], txs), 2026, A.MODE_DUE, TODAY)["monthly_fixed"]
    assert [r["id"] for r in res["items"]] == [1]
    assert res["items"][0]["amount"] == 10500 and res["items"][0]["source"] == "actual"  # Mai doppelt -> April
    assert res["total"] == 10500 and res["income"] == 300000


def test_due_hint_only_for_fixed_items():
    fixed = item(id=1, interval=12)
    variable = item(id=2, kind="variable", interval=12)
    hints = A.analyse(data([fixed, variable]), 2026, A.MODE_DUE, TODAY)["hints"]
    assert hints["due_unknown"] == [1]


def test_irregular_item_is_not_projected():
    it = item(kind="variable", interval=12, amounts=[["2025-01", 120000]], irregular=True)
    txs = [tx(1, "2026-03-10", 50000, 1)]
    res = A.analyse(data([it], txs), 2026, A.MODE_DUE, TODAY)
    months = res["totals"]["months"]
    assert months[2] == 50000 and months[5] == 0 and months[11] == 0
    assert A.forecast_item(it, {"2026-03": 50000}, TODAY)["forecast"] == 0


def test_persons_breakdown_independent_of_person_filter():
    d = data(
        [item(id=1, person_id=None), item(id=2, person_id=7, category_id=2, amounts=[["2025-01", 5000]])],
        transactions=[{"id": 1, "date": "2026-03-10", "amount": 2500, "type": "expense", "category_id": 2,
                       "item_id": None, "person_id": 8, "account_id": 1}],
    )
    d["persons"] = [{"id": 7, "name": "Miri", "color": "#ff0000", "sort": 0}, {"id": 8, "name": "Lea", "color": None, "sort": 1}]
    for person in (None, 7):
        res = A.analyse(d, 2026, A.MODE_DUE, TODAY, person=person)
        rows = {r["id"]: r for r in res["persons"]}
        assert [r["name"] for r in res["persons"]] == ["Familie", "Miri", "Lea"]
        assert rows[None]["total"] == 120000 and rows[7]["total"] == 60000 and rows[8]["total"] == 2500
        assert rows[8]["months"][2] == 2500 and rows[8]["singles"] == 2500
        assert rows[7]["categories"][0]["id"] == 2 and rows[7]["prev_total"] == 60000
        assert abs(sum(r["share"] for r in res["persons"]) - 1) < 1e-9


def test_upcoming_reserve_and_pace():
    d = data(
        [item(id=1), item(id=2, interval=12, start_month=8, amounts=[["2025-01", 60000]]),
         item(id=3, interval=3, start_month=1, amounts=[["2025-01", 3000]])],
        transactions=[
            {"id": 1, "date": "2026-05-03", "amount": 1000, "type": "expense", "category_id": 2, "item_id": None, "person_id": None, "account_id": 1},
            {"id": 2, "date": "2026-05-20", "amount": 3000, "type": "expense", "category_id": 2, "item_id": None, "person_id": None, "account_id": 1},
            {"id": 3, "date": "2026-06-02", "amount": 500, "type": "expense", "category_id": 2, "item_id": None, "person_id": None, "account_id": 1},
        ],
    )
    res = A.analyse(d, 2026, A.MODE_DUE, TODAY)
    up = res["upcoming"]
    assert up["months"][0] == "2026-06" and len(up["months"]) == 6
    assert [(r["id"], r["month"]) for r in up["items"]] == [(3, "2026-07"), (2, "2026-08"), (3, "2026-10")]
    assert up["reserve"] == 60000 / 12 + 3000 * 4 / 12
    p = res["pace"]
    assert p["day"] == 15 and p["days"] == 30 and p["months_used"] == 1
    assert p["typical"][2] == 1000 and p["typical"][19] == 4000 and p["current"][-1] == 500
    assert len(p["current"]) == 15
    assert A.analyse(d, 2025, A.MODE_DUE, TODAY)["pace"] is None


def test_account_filter_counts_transfers_and_outside_per_account():
    d = data(
        [item(id=1, type="income", account_id=2, amounts=[["2025-01", 300000]]),
         item(id=2, type="transfer", account_id=2, target_account_id=1, amounts=[["2025-01", 200000]]),
         item(id=3, account_id=2, amounts=[["2025-01", 50000]])],
        transactions=[
            {"id": 1, "date": "2026-03-02", "amount": 100000, "type": "expense", "category_id": 9, "item_id": None, "person_id": None, "account_id": 2},
            {"id": 2, "date": "2026-03-20", "amount": 95000, "type": "income", "category_id": 9, "item_id": None, "person_id": None, "account_id": 2},
            {"id": 3, "date": "2026-04-02", "amount": 70000, "type": "expense", "category_id": 9, "item_id": None, "person_id": None, "account_id": 1},
        ],
        categories=[{"id": 1, "name": "Wohnen", "color": "#000000", "sort": 0},
                    {"id": 9, "name": "Anlagen", "color": "#999999", "sort": 9, "excluded": True}],
    )
    res = A.analyse(d, 2026, A.MODE_DUE, TODAY, account=2)
    t = res["totals"]
    assert t["transfers_out_months"] == [200000] * 12 and t["transfers_in_months"] == [0] * 12
    assert t["balance_year"] == 12 * (300000 - 200000 - 50000)
    assert [x["id"] for x in res["transfers"]] == [2]
    # nur Konto 2: Kauf und Verkauf heben sich fast auf, Konto 1 zählt nicht
    assert res["outside"]["expenses"] == 100000 and res["outside"]["income"] == 95000
    assert res["outside"]["categories"][0]["months"][2] == 100000
    everyone = A.analyse(d, 2026, A.MODE_DUE, TODAY)
    assert everyone["transfers"] == [] and everyone["totals"]["transfers_out_months"] == [0] * 12
    assert everyone["outside"]["expenses"] == 170000


def test_card_settlement_counts_as_internal_transfer_and_transfers_in_actual_basis():
    d = data(
        [item(id=1, type="income", account_id=2, amounts=[["2025-01", 300000]]),
         item(id=2, type="transfer", account_id=2, target_account_id=1, amounts=[["2025-01", 150000]])],
        transactions=[
            {"id": 1, "date": "2026-03-02", "amount": 300000, "type": "income", "category_id": None, "item_id": 1, "person_id": None, "account_id": 2},
            {"id": 2, "date": "2026-03-31", "amount": 40000, "type": "expense", "category_id": 11, "item_id": None, "person_id": None, "account_id": 2},
        ],
        categories=[{"id": 1, "name": "Wohnen", "color": "#000000", "sort": 0},
                    {"id": 11, "name": "Kreditkarten-Ausgleich", "color": "#999999", "sort": 9, "excluded": 2}],
    )
    res = A.analyse(d, 2026, A.MODE_DUE, TODAY, account=2, basis=A.BASIS_ACTUAL)
    t = res["totals"]
    # Umbuchung zählt trotz Ist-Basis (der Import legt keine an), nur bis zum laufenden Monat
    assert t["transfers_out_months"][2] == 150000 + 40000
    assert t["transfers_out_months"][TODAY.month] == 0
    assert {x["id"] for x in res["transfers"]} == {2, "c11"}
    card = next(x for x in res["transfers"] if x["id"] == "c11")
    assert card["label"] == "Kreditkarten-Ausgleich" and card["from"] == 2 and card["to"] is None
    # nicht unter "außerhalb" (Sparen) und ohne Kontofilter unsichtbar
    assert res["outside"]["expenses"] == 0
    everyone = A.analyse(d, 2026, A.MODE_DUE, TODAY, basis=A.BASIS_ACTUAL)
    assert everyone["transfers"] == [] and everyone["outside"]["expenses"] == 0
    acc = next(a for a in everyone["accounts"] if a["id"] == 2)
    assert acc["transfers_out"] > 0


def test_account_filter_follows_booking_account_not_item_account():
    d = data(
        [item(id=1, kind="variable", interval=12, account_id=1, amounts=[["2025-01", 120000]])],
        transactions=[
            {"id": 1, "date": "2026-03-05", "amount": 50000, "type": "expense", "category_id": 1, "item_id": 1, "person_id": None, "account_id": 2},
            {"id": 2, "date": "2026-04-05", "amount": 7000, "type": "expense", "category_id": 1, "item_id": 1, "person_id": None, "account_id": 1},
        ],
    )
    alex = A.analyse(d, 2026, A.MODE_DUE, TODAY, account=2, basis=A.BASIS_ACTUAL)
    assert alex["totals"]["expenses_year"] == 50000
    shared = A.analyse(d, 2026, A.MODE_DUE, TODAY, account=1, basis=A.BASIS_ACTUAL)
    assert shared["totals"]["expenses_year"] == 7000
    rows = {a["id"]: a for a in A.analyse(d, 2026, A.MODE_DUE, TODAY, basis=A.BASIS_ACTUAL)["accounts"]}
    assert round(rows[2]["expenses"] * 12) == 50000 and round(rows[1]["expenses"] * 12) == 7000
