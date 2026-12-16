"""Wiederkehrende Zahlungen erkennen und Amazon-Bestellverlauf verknüpfen."""

from __future__ import annotations

from datetime import date

import pytest

from custom_components.ha_finance.core import Caller, FinanceCore, Settings
from custom_components.ha_finance.pin import PinGuard, hash_pin
from custom_components.ha_finance.storage import Storage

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


_MISC: dict[int, int] = {}


def _tx(st, d, amount, cp, note="", **kw):
    if "category_id" not in kw and "item_id" not in kw:
        if id(st) not in _MISC:
            _MISC[id(st)] = st.save_category({"name": "Sonstiges"})
        kw["category_id"] = _MISC[id(st)]
    return st.save_transaction({"date": d, "amount": amount, "counterparty": cp, "note": note, "source": "import", **kw})


def test_recurring_detects_subscriptions_and_contracts(core, st):
    acc = st.save_account({"name": "Konto", "kind": "shared"})
    fun = st.save_category({"name": "Freizeit"})
    fixed = st.save_item({"name": "Miete", "category_id": fun, "account_id": acc, "amount": 115000})
    for m in range(7, 13):
        _tx(st, f"2026-{m:02d}-05", 1099, "PAYPAL *SPOTIFY", category_id=fun, account_id=acc)
        _tx(st, f"2026-{m:02d}-01", 115000, "Mustermann Vermietung", item_id=fixed, category_id=fun, account_id=acc)
        # Abschlag mit Mandat, Betrag ändert sich einmal
        _tx(st, f"2026-{m:02d}-02", 11200 if m < 10 else 12500, "Stadtwerke",
            "Gläubiger-ID DE98ZZZ09999999999 Mandatsref. SWM-1", account_id=acc)
        # Einkäufe ohne Rhythmus
        _tx(st, f"2026-{m:02d}-{10 + m:02d}", 3000 + m * 517, "REWE Markt", account_id=acc)
    for y in (2025, 2026):
        _tx(st, f"{y}-03-15", 8990, "Amazon Prime", "Jahresmitgliedschaft", account_id=acc)
    _tx(st, "2026-01-10", 999, "Altes Abo", account_id=acc)
    _tx(st, "2026-02-10", 999, "Altes Abo", account_id=acc)
    _tx(st, "2026-03-10", 999, "Altes Abo", account_id=acc)  # seit März gekündigt
    res = core.dispatch("recurring", {}, TRUSTED)["suggestions"]
    by_name = {r["name"]: r for r in res}
    assert set(by_name) == {"Spotify", "Stadtwerke", "Amazon"}
    sp = by_name["Spotify"]
    assert sp["interval"] == 1 and sp["count"] == 6 and sp["amount"] == 1099 and sp["category_id"] == fun
    sw = by_name["Stadtwerke"]
    assert sw["amount"] == 12500 and sw["amounts_vary"] and sw["mandate"] == "SWM-1"
    assert by_name["Amazon"]["interval"] == 12 and by_name["Amazon"]["start_month"] == 3
    # übernehmen: neuer Posten, Buchungen zugeordnet -> kein Vorschlag mehr
    out = core.dispatch("recurring_adopt", {"tx_ids": sp["tx_ids"], "item": {
        "name": "Spotify", "category_id": fun, "account_id": acc, "amount": 1099, "interval": 1}}, TRUSTED)
    assert out["count"] == 6
    # ausblenden
    core.dispatch("dismiss", {"key": sw["key"]}, TRUSTED)
    left = {r["name"] for r in core.dispatch("recurring", {}, TRUSTED)["suggestions"]}
    assert left == {"Amazon"}
    exported = st.export_data()
    assert exported["dismissed"][0]["key"] == sw["key"]


def test_amazon_links_by_order_and_amount(core, st):
    acc = st.save_account({"name": "Konto", "kind": "shared"})
    t1 = _tx(st, "2026-12-16", 4297, "AMAZON PAYMENTS EUROPE", "302-1234567-1234567 Amazon.de", account_id=acc)
    t2 = _tx(st, "2026-12-09", 1999, "AMZN Mktp DE*2X3YZ12AB", account_id=acc)
    t3 = _tx(st, "2026-12-03", 5998, "Amazon EU S.a.r.L.", account_id=acc)
    _tx(st, "2026-12-09", 1999, "Buchladen", account_id=acc)  # gleicher Betrag, anderer Händler
    shipments = [
        {"key": "302-1234567-1234567|2026-12-15", "order_id": "302-1234567-1234567", "date": "2026-12-14",
         "ship_date": "2026-12-15", "amount": 4297, "items": [{"name": "USB-C Kabel"}, {"name": "Taschenlampe"}]},
        {"key": "305-1111111-2222222|2026-12-08", "order_id": "305-1111111-2222222", "date": "2026-12-07",
         "ship_date": "2026-12-08", "amount": 1999, "items": [{"name": "Buch: Gartenbau"}]},
        # eine Bestellung, zwei Lieferungen, eine Abbuchung über die Summe
        {"key": "306-3333333-4444444|2026-12-01", "order_id": "306-3333333-4444444", "date": "2026-11-30",
         "ship_date": "2026-12-01", "amount": 2999, "items": [{"name": "Spielzeug A"}]},
        {"key": "306-3333333-4444444|2026-12-02", "order_id": "306-3333333-4444444", "date": "2026-11-30",
         "ship_date": "2026-12-02", "amount": 2999, "items": [{"name": "Spielzeug B"}]},
        {"key": "307-5555555-6666666|2026-12-10", "order_id": "307-5555555-6666666", "date": "2026-12-10",
         "ship_date": "2026-12-10", "amount": 777, "items": [{"name": "Kreditkarte bezahlt"}]},
    ]
    res = core.dispatch("amazon_match", {"shipments": shipments}, TRUSTED)
    by_tx = {m["tx_id"]: m for m in res["matches"]}
    assert set(by_tx) == {t1, t2, t3}
    assert by_tx[t1]["confidence"] == 1.0 and by_tx[t1]["note"].startswith("Amazon: USB-C Kabel; Taschenlampe")
    assert "Bestellung 302-1234567-1234567" in by_tx[t1]["note"]
    assert by_tx[t2]["confidence"] == 0.85
    assert "ganze Bestellung" in by_tx[t3]["reason"]
    assert [u["order_id"] for u in res["unmatched"]] == ["307-5555555-6666666"]
    cat = st.save_category({"name": "Haushalt"})
    links = [{"key": m["key"], "order_id": m["order_id"], "tx_id": m["tx_id"], "note": m["note"],
              "category_id": cat} for m in res["matches"]]
    assert core.dispatch("amazon_apply", {"links": links}, TRUSTED)["linked"] == 3
    assert st.transaction(t1)["note"].startswith("Amazon: USB-C") and st.transaction(t1)["category_id"] == cat
    # erneut: alles schon verknüpft, nichts doppelt
    again = core.dispatch("amazon_match", {"shipments": shipments}, TRUSTED)
    assert again["already"] == 2 and not again["matches"]
    assert core.dispatch("amazon_apply", {"links": links}, TRUSTED)["linked"] == 0
    # Export/Import behält die Verknüpfungen
    st.import_data(st.export_data())
    assert len(st.amazon_links()) == 3
