"""Händlerkennung und Lernen aus Zuordnungen (ohne Home Assistant)."""

from __future__ import annotations

import pytest

from custom_components.ha_finance.matching import suggest
from custom_components.ha_finance.merchant import merchant
from custom_components.ha_finance.storage import Storage


@pytest.mark.parametrize(
    ("cp", "note", "name", "via"),
    [
        ("PAYPAL *SPOTIFY", "", "Spotify", "PayPal"),
        ("PayPal Europe S.a.r.l. et Cie S.C.A", "1043837163928 PP.8221.PP . SPOTIFY, Ihr Einkauf bei SPOTIFY", "Spotify", "PayPal"),
        ("PayPal (Europe) S.a.r.l. et Cie., S.C.A.", ". Zalando SE, Ihr Einkauf bei Zalando SE", "Zalando SE", "PayPal"),
        ("Kartenzahlung VISA REWE MARKT 4711", "Musterstadt", "REWE MARKT", None),
        ("SumUp *Baeckerei Schmidt", "", "Baeckerei Schmidt", "SumUp"),
        ("REWE Markt GmbH//Musterstadt/DE", "", "REWE Markt GmbH", None),
        ("AMZN Mktp DE*2X3YZ12AB", "", "Amazon", None),
        ("Lastschrift AMAZON PAYMENTS EUROPE", "302-1234567-1234567 Amazon.de", "Amazon", None),
        ("GOOGLE *YouTube Premium", "", "YouTube", "Google"),
        ("Miri Muster", "Haushaltsgeld", "Miri Muster", None),
    ],
)
def test_merchant_names(cp, note, name, via):
    m = merchant(cp, note)
    assert (m["name"], m["via"]) == (name, via)


def test_creditor_and_mandate():
    m = merchant("Stadtwerke Musterstadt GmbH", "Abschlag Strom Gläubiger-ID DE98ZZZ09999999999 Mandatsref. SWM-4711")
    assert m["creditor_id"] == "DE98ZZZ09999999999" and m["mandate"] == "SWM-4711"


@pytest.fixture
def st():
    s = Storage(":memory:")
    s.open()
    yield s
    s.close()


def _tx(st, date, amount, cp, note="", **kw):
    return st.save_transaction({"date": date, "amount": amount, "counterparty": cp, "note": note, "source": "import", **kw})


def test_learning_majority_and_confidence(st):
    acc = st.save_account({"name": "Konto", "kind": "shared"})
    food = st.save_category({"name": "Lebensmittel"})
    fun = st.save_category({"name": "Freizeit"})
    music = st.save_item({"name": "Musikdienst", "category_id": fun, "account_id": acc, "amount": 1099})
    for d in ("2026-01-03", "2026-02-03", "2026-03-03"):
        _tx(st, d, 5000, "VISA REWE MARKT 4711", category_id=food, account_id=acc)
    _tx(st, "2026-03-20", 900, "REWE MARKT 0815", category_id=fun, account_id=acc)  # einmal anders
    _tx(st, "2026-03-05", 1099, "PayPal Europe S.a.r.l. et Cie S.C.A", "Ihr Einkauf bei SPOTIFY", item_id=music, account_id=acc)
    _tx(st, "2026-03-06", 7999, "PayPal Europe S.a.r.l. et Cie S.C.A", "Ihr Einkauf bei Zalando SE", category_id=fun, account_id=acc)
    rows = [
        {"date": "2026-04-03", "amount": 4800, "type": "expense", "account_id": acc, "counterparty": "Kartenzahlung REWE MARKT 1234"},
        {"date": "2026-04-05", "amount": 1099, "type": "expense", "account_id": acc, "counterparty": "PAYPAL *SPOTIFY"},
        {"date": "2026-04-07", "amount": 2999, "type": "expense", "account_id": acc, "counterparty": "PayPal Europe S.a.r.l.",
         "note": "Ihr Einkauf bei Thalia"},
        {"date": "2026-04-08", "amount": 1500, "type": "expense", "account_id": acc, "counterparty": "REWE City Markt"},
    ]
    sug = suggest(rows, st.snapshot(), [])
    assert sug[0]["category_id"] == food and sug[0]["source"] == "history"
    assert "3 von 4" in sug[0]["reason"] and 0.6 <= sug[0]["confidence"] < 0.85
    # PayPal-Zahlung: gelernt über den Händler, nicht über PayPal
    assert sug[1]["item_id"] == music and sug[1]["merchant"] == "Spotify" and sug[1]["via"] == "PayPal"
    assert sug[2]["source"] is None and sug[2]["merchant"] == "Thalia"
    # ähnlicher Händler nur mit eindeutiger Zuordnung: "rewe" ist uneinheitlich -> kein Vorschlag
    assert sug[3]["source"] is None
    assert sug[1]["rule_pattern"] == "Spotify"


def test_contract_by_creditor_beats_name(st):
    acc = st.save_account({"name": "Konto", "kind": "shared"})
    cat = st.save_category({"name": "Wohnen"})
    strom = st.save_item({"name": "Strom", "category_id": cat, "account_id": acc, "amount": 11200})
    gas = st.save_item({"name": "Gas", "category_id": cat, "account_id": acc, "amount": 6000})
    _tx(st, "2026-03-02", 11200, "Stadtwerke", "Gläubiger-ID DE98ZZZ09999999999 Mandatsref. SWM-1", item_id=strom, account_id=acc)
    _tx(st, "2026-03-02", 6000, "Stadtwerke", "Gläubiger-ID DE98ZZZ09999999999 Mandatsref. SWM-2", item_id=gas, account_id=acc)
    rows = [{"date": "2026-04-02", "amount": 6000, "type": "expense", "account_id": acc, "counterparty": "Stadtwerke",
             "note": "Abschlag Strom und Gas Gläubiger-ID DE98ZZZ09999999999 Mandatsref. SWM-2"}]
    sug = suggest(rows, st.snapshot(), [])[0]
    assert sug["item_id"] == gas and sug["confidence"] >= 0.9 and "Mandat SWM-2" in sug["reason"]


def test_rule_for_processor_does_not_catch_all(st):
    acc = st.save_account({"name": "Konto", "kind": "shared"})
    fun = st.save_category({"name": "Freizeit"})
    rules = [{"id": 1, "pattern": "paypal europe s a r l et cie s c a", "item_id": None, "category_id": fun,
              "person_id": None, "tax": None, "action": "assign"}]
    rows = [{"date": "2026-04-07", "amount": 2999, "type": "expense", "account_id": acc,
             "counterparty": "PayPal Europe S.a.r.l. et Cie S.C.A", "note": "Ihr Einkauf bei Thalia"}]
    assert suggest(rows, st.snapshot(), rules)[0]["source"] is None
