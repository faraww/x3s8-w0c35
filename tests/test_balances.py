"""Kontostand zum Stichtag abgleichen."""

from __future__ import annotations

from datetime import date

import pytest

from custom_components.ha_finance.core import Caller, FinanceCore, Settings
from custom_components.ha_finance.pin import PinGuard, hash_pin
from custom_components.ha_finance.storage import Storage, ValidationError

TRUSTED = Caller(user_id="vertraut", name="Tester")


@pytest.fixture
def st():
    s = Storage(":memory:")
    s.open()
    yield s
    s.close()


@pytest.fixture
def core(st):
    pin_hash, salt = hash_pin("1234")
    return FinanceCore(st, PinGuard(pin_hash, salt), Settings(trusted_users=["vertraut"]), today=lambda: date(2026, 12, 16))


def test_reconcile_finds_gap_and_counts_transfers(core, st):
    cat = st.save_category({"name": "Haushalt"})
    alex = st.save_account({"name": "Konto Alex", "kind": "private"})
    shared = st.save_account({"name": "Gemeinschaftskonto", "kind": "shared"})
    plan = st.save_item({"name": "Anteil Haushalt", "type": "transfer", "account_id": alex, "target_account_id": shared,
                         "amount": 150000, "valid_from": "2026-01"})
    st.set_override(plan, "2026-10", 100000, "aus Kontoimport")  # Ist im Oktober
    st.save_transaction({"date": "2026-10-28", "amount": 360000, "type": "income", "account_id": alex, "note": "Gehalt"})
    st.save_transaction({"date": "2026-10-05", "amount": 5000, "category_id": cat, "account_id": alex})
    st.save_transaction({"date": "2026-10-06", "amount": -1000, "category_id": cat, "account_id": alex})  # Gutschrift
    st.save_transaction({"date": "2026-11-05", "amount": 9999, "category_id": cat, "account_id": shared})  # anderes Konto
    st.save_balance({"account_id": alex, "date": "2026-09-30", "amount": 200000})
    st.save_balance({"account_id": alex, "date": "2026-11-30", "amount": 300000})
    res = core.dispatch("balances", {}, TRUSTED)
    acc = next(a for a in res["accounts"] if a["account_id"] == alex)
    per = acc["periods"][0]
    # 2.000 + 3.600 Gehalt − 40 Ausgaben − 1.000 Okt (Ist) − 1.500 Nov (Plan) = 3.060
    assert per["income"] == 360000 and per["expenses"] == 4000
    assert per["transfers_out"] == 250000 and per["planned"] == -150000
    assert per["expected"] == 306000 and per["diff"] == -6000
    assert [m["month"] for m in per["months"]] == ["2026-10", "2026-11"]
    # errechneter Stand heute: Dezember-Plan (Monatsanfang) seit dem letzten Stand
    assert acc["now"]["expected"] == 300000 - 150000
    moves = core.dispatch("balance_moves", {"account_id": alex, "start": "2026-09-30", "end": "2026-11-30"}, TRUSTED)
    assert len(moves) == 5 and sum(m["amount"] for m in moves) == 106000
    # gleicher Stichtag ersetzt, löschen, Export/Import
    st.save_balance({"account_id": alex, "date": "2026-11-30", "amount": 294000})
    assert len(st.balances()) == 2
    st.import_data(st.export_data())
    assert [b["amount"] for b in st.balances()] == [200000, 294000]
    core.dispatch("delete_balance", {"id": st.balances()[0]["id"]}, TRUSTED)
    assert len(st.balances()) == 1
    with pytest.raises(ValidationError):
        st.save_balance({"account_id": alex, "date": "2026-11-30", "amount": "1.000"})
