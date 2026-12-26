"""Tests für Speicher, PIN und Befehlsschicht (ohne Home Assistant)."""

from __future__ import annotations

from datetime import date

import pytest

from custom_components.ha_finance.core import AccessDenied, Caller, FinanceCore, Settings
from custom_components.ha_finance.pin import (
    LOCKOUT_SECONDS,
    MAX_FAILURES,
    PinGuard,
    PinLockedError,
    hash_pin,
    valid_pin_format,
    verify_pin,
)
from custom_components.ha_finance.storage import Storage, ValidationError


@pytest.fixture
def storage():
    st = Storage(":memory:")
    st.open()
    yield st
    st.close()


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def core(storage, clock):
    pin_hash, salt = hash_pin("1234")
    return FinanceCore(
        storage,
        PinGuard(pin_hash, salt, clock=clock),
        Settings(trusted_users=["vertraut"], unlock_minutes=10, kiosk_lock_minutes=2),
        today=lambda: date(2026, 6, 15),
    )


TRUSTED = Caller(user_id="vertraut", name="Tester")


def _seed(st: Storage):
    cat = st.save_category({"name": "Auto", "color": "#257de0"})
    person = st.save_person({"name": "Kind"})
    acc = st.save_account({"name": "Gemeinschaftskonto", "kind": "shared"})
    item = st.save_item({
        "name": "Tanken", "kind": "variable", "category_id": cat, "account_id": acc,
        "interval": 1, "amount": 9000, "valid_from": "2025-01",
    })
    return cat, person, acc, item


# ----------------------------------------------------------------- storage
def test_item_amount_history_and_correction(storage):
    _, _, _, item = _seed(storage)
    storage.set_amount(item, "2026-07", 10000)
    storage.correct_amount(item, "2026-08", 11000)  # korrigiert den ab-Juli-Eintrag
    amounts = storage.snapshot()["items"][0]["amounts"]
    assert amounts == [["2025-01", 9000], ["2026-07", 11000]]
    storage.delete_amount(item, "2026-07")
    with pytest.raises(ValidationError):
        storage.delete_amount(item, "2025-01")


def test_overrides(storage):
    _, _, _, item = _seed(storage)
    storage.set_override(item, "2026-03", 5000, "Nachzahlung")
    snap = storage.snapshot()["items"][0]
    assert snap["overrides"] == {"2026-03": 5000}
    assert snap["override_notes"] == {"2026-03": "Nachzahlung"}
    storage.set_override(item, "2026-03", None)
    assert storage.snapshot()["items"][0]["overrides"] == {}


def test_validation(storage):
    cat, _, acc, _ = _seed(storage)
    with pytest.raises(ValidationError):
        storage.save_item({"name": "", "category_id": cat})
    with pytest.raises(ValidationError):
        storage.save_item({"name": "X", "interval": 5})
    with pytest.raises(ValidationError):
        storage.save_item({"name": "X", "type": "transfer", "account_id": acc})
    with pytest.raises(ValidationError):
        storage.save_item({"name": "X", "category_id": 999})
    with pytest.raises(ValidationError):
        storage.save_transaction({"date": "2026-02-30", "amount": 100, "category_id": cat})
    with pytest.raises(ValidationError):
        storage.save_transaction({"date": "2026-02-01", "amount": 100})  # Bereich fehlt
    with pytest.raises(ValidationError):
        storage.delete_category(cat)  # noch verwendet


def test_transaction_linked_to_variable_item_takes_category(storage):
    cat, _, _, item = _seed(storage)
    tx = storage.save_transaction({"date": "2026-02-01", "amount": 7000, "item_id": item})
    row = storage.transactions(2026, 2)[0]
    assert row["id"] == tx and row["category_id"] == cat


def test_actuals_only_for_expense_items(storage):
    cat, _, acc, _ = _seed(storage)
    fixed = storage.save_item({"name": "Miete", "category_id": cat, "amount": 100000})
    tx = storage.save_transaction({"date": "2026-02-01", "amount": 100, "item_id": fixed})
    assert storage.transaction(tx)["item_id"] == fixed  # fixe Posten bekommen Istwerte (Kontodaten)
    income = storage.save_item({"name": "Gehalt", "type": "income", "account_id": acc, "amount": 1})
    with pytest.raises(ValidationError):  # Ausgabe auf Einnahmen-Posten
        storage.save_transaction({"date": "2026-02-01", "amount": 100, "item_id": income, "category_id": cat})
    # Einnahme auf Einnahmen-Posten zählt als Istwert
    tx = storage.save_transaction({"date": "2026-02-01", "amount": 100, "type": "income", "item_id": income})
    assert storage.transaction(tx)["item_id"] == income


def test_export_import_roundtrip(storage):
    cat, person, acc, item = _seed(storage)
    storage.set_amount(item, "2026-07", 9500)
    storage.set_override(item, "2026-02", 100)
    storage.save_transaction({"date": "2026-02-01", "amount": 7000, "item_id": item, "person_id": person})
    exported = storage.export_data()

    other = Storage(":memory:")
    other.open()
    counts = other.import_data(exported)
    assert counts == {"categories": 1, "persons": 1, "accounts": 1, "items": 1, "transactions": 1}
    a, b = storage.snapshot(), other.snapshot()
    for key in ("categories", "persons", "accounts"):
        assert [r["name"] for r in a[key]] == [r["name"] for r in b[key]]
    assert a["items"][0]["amounts"] == b["items"][0]["amounts"]
    assert a["items"][0]["overrides"] == b["items"][0]["overrides"]
    assert b["transactions"][0]["person_id"] == b["persons"][0]["id"]


def test_import_is_atomic(storage):
    _seed(storage)
    before = storage.snapshot()
    bad = {"format": "ha_finance", "version": 1, "categories": [{"id": 1, "name": "A"}],
           "items": [{"id": 1, "name": "", "category_id": 1}]}
    with pytest.raises(ValidationError):
        storage.import_data(bad)
    assert storage.snapshot()["items"] == before["items"]
    with pytest.raises(ValidationError):
        storage.import_data({"format": "anders"})


# --------------------------------------------------------------------- pin
def test_pin_hash_and_format():
    pin_hash, salt = hash_pin("0815")
    assert verify_pin("0815", pin_hash, salt)
    assert not verify_pin("0816", pin_hash, salt)
    assert valid_pin_format("0000") and not valid_pin_format("123") and not valid_pin_format("12a4")


def test_pin_lockout_and_sessions(clock):
    pin_hash, salt = hash_pin("1234")
    guard = PinGuard(pin_hash, salt, clock=clock)
    for _ in range(MAX_FAILURES - 1):
        with pytest.raises(ValueError):
            guard.unlock("u", "0000", 5)
    with pytest.raises(PinLockedError):
        guard.unlock("u", "0000", 5)
    with pytest.raises(PinLockedError):
        guard.unlock("u", "1234", 5)  # gesperrt, obwohl richtig
    clock.t += LOCKOUT_SECONDS + 1
    token = guard.unlock("u", "1234", 5)
    assert guard.check("u", token)
    assert not guard.check("other", token)
    clock.t += 4 * 60
    assert guard.check("u", token)  # gleitend verlängert
    clock.t += 6 * 60
    assert not guard.check("u", token)


# -------------------------------------------------------------------- core
def test_trusted_user_has_access(core):
    assert core.dispatch("status", {}, Caller("vertraut"))["access"] == "full"
    assert core.dispatch("data", {}, Caller("vertraut"))["categories"] == []


def test_untrusted_user_needs_pin(core):
    guest = Caller("gast")
    assert core.dispatch("status", {}, guest)["access"] == "none"
    with pytest.raises(AccessDenied):
        core.dispatch("data", {}, guest)
    with pytest.raises(AccessDenied):
        core.dispatch("unlock", {"pin": "9999"}, guest)
    token = core.dispatch("unlock", {"pin": "1234"}, guest)["token"]
    assert core.dispatch("data", {}, Caller("gast", token=token))["persons"] == []


def test_kiosk_always_needs_pin_even_for_trusted(core):
    with pytest.raises(AccessDenied):
        core.dispatch("analysis", {}, Caller("vertraut", kiosk=True))
    res = core.dispatch("unlock", {"pin": "1234"}, Caller("vertraut", kiosk=True))
    assert res["minutes"] == 2
    assert core.dispatch("analysis", {}, Caller("vertraut", token=res["token"], kiosk=True))["year"] == 2026


def test_quick_entry_without_pin(core, storage):
    cat, _, _, item = _seed(storage)
    guest = Caller("gast", name="Tablet", kiosk=True)
    with pytest.raises(AccessDenied):
        core.dispatch("quick_data", {}, guest)
    core.settings.quick_entry_without_pin = True
    ctx = core.dispatch("quick_data", {}, guest)
    assert ctx["tiles"][0]["variants"][0]["item_id"] == item
    assert "amounts" not in str(ctx) and "amount" not in str(ctx)
    core.dispatch("quick_add", {"amount": 4000, "category_id": cat}, guest)
    assert storage.transactions(2026, 6)[0]["created_by"] == "Tablet"
    with pytest.raises(AccessDenied):
        core.dispatch("analysis", {}, guest)
    with pytest.raises(AccessDenied):
        core.dispatch("delete_transaction", {"id": 1}, guest)


def test_quick_data_tiles_and_default_person(core, storage):
    cat = storage.save_category({"name": "Gesundheit"})
    car = storage.save_category({"name": "Auto"})
    a = storage.save_person({"name": "Person A", "ha_user_id": "vertraut"})
    shared = storage.save_account({"name": "Gemeinsam", "kind": "shared"})
    own = storage.save_account({"name": "Privat A", "kind": "private", "person_id": a})
    fam = storage.save_item({"name": "Apotheke", "kind": "variable", "category_id": cat, "account_id": shared, "amount": 100})
    pers = storage.save_item({"name": "Apotheke", "kind": "variable", "category_id": cat, "person_id": a, "account_id": own, "amount": 100})
    fuel = storage.save_item({"name": "Tanken (Schätzung)", "kind": "variable", "category_id": car, "account_id": shared, "amount": 100})
    storage.save_item({"name": "Miete", "kind": "fixed", "category_id": cat, "amount": 100})
    for _ in range(3):
        storage.save_transaction({"date": "2026-06-01", "amount": 100, "item_id": fuel})

    ctx = core.dispatch("quick_data", {}, Caller("vertraut"))
    assert ctx["default_person_id"] == a
    labels = [t["label"] for t in ctx["tiles"]]
    assert labels == ["Tanken", "Apotheke"]  # häufigste zuerst, Klammerzusatz entfernt, fixe Posten fehlen
    apo = ctx["tiles"][1]
    assert {v["item_id"] for v in apo["variants"]} == {fam, pers}
    assert ctx["categories"][0]["name"] == "Auto"  # meistgenutzter Bereich zuerst


def test_quick_undo(core, storage):
    cat, _, _, _ = _seed(storage)
    core.settings.quick_entry_without_pin = True
    tablet = Caller("gast", name="Tablet", kiosk=True)
    other = Caller("gast2", name="Anderes Gerät", kiosk=True)
    tx = core.dispatch("quick_add", {"amount": 990, "category_id": cat}, tablet)["id"]
    with pytest.raises(ValidationError):
        core.dispatch("quick_undo", {"id": tx}, other)
    core.dispatch("quick_undo", {"id": tx}, tablet)
    assert storage.transaction(tx) is None
    with pytest.raises(ValidationError):
        core.dispatch("quick_undo", {"id": tx}, tablet)


def test_person_user_mapping_is_unique(storage):
    a = storage.save_person({"name": "A", "ha_user_id": "u1"})
    b = storage.save_person({"name": "B", "ha_user_id": "u1"})
    persons = {p["id"]: p for p in storage.snapshot()["persons"]}
    assert persons[a]["ha_user_id"] is None and persons[b]["ha_user_id"] == "u1"


def test_migration_from_v1(tmp_path):
    import sqlite3

    from custom_components.ha_finance.storage import SCHEMA

    path = tmp_path / "alt.db"
    conn = sqlite3.connect(path)
    conn.executescript(SCHEMA)
    conn.execute("INSERT INTO persons(name) VALUES ('Alt')")
    conn.execute("PRAGMA user_version = 1")
    conn.commit()
    conn.close()
    st = Storage(path)
    st.open()
    person = st.snapshot()["persons"][0]
    assert person["name"] == "Alt" and person["ha_user_id"] is None
    st.close()


def test_writes_notify_and_log(core):
    calls = []
    core.listeners.append(lambda: calls.append(1))
    core.dispatch("seed_defaults", {}, Caller("vertraut"))
    assert calls == [1]
    with pytest.raises(ValidationError):
        core.dispatch("seed_defaults", {}, Caller("vertraut"))


def test_service_by_name(core, storage):
    cat, kid, acc, item = _seed(storage)
    res = core.add_transaction_by_name({"betrag": 5500, "posten": "tanken", "person": "Kind"}, "Erwachsener")
    row = storage.transaction(res["id"])
    assert row["source"] == "service" and row["item_id"] == item and row["category_id"] == cat
    assert row["person_id"] == kid and row["account_id"] == acc
    assert res == {"id": res["id"], "betrag": 55.0, "posten": "Tanken", "bereich": "Auto", "person": "Kind"}
    with pytest.raises(ValidationError):
        core.add_transaction_by_name({"betrag": 1, "bereich": "Unbekannt"}, None)
    with pytest.raises(ValidationError):
        core.add_transaction_by_name({"betrag": 1, "posten": "Gibtsnicht"}, None)


def test_service_posten_variants_and_fallbacks(core, storage):
    cat = storage.save_category({"name": "Gesundheit"})
    gift = storage.save_category({"name": "Freizeit"})
    a = storage.save_person({"name": "Person A", "ha_user_id": "user-a"})
    shared = storage.save_account({"name": "Gemeinsam", "kind": "shared"})
    own = storage.save_account({"name": "Privat A", "kind": "private", "person_id": a})
    fam = storage.save_item({"name": "Apotheke", "kind": "variable", "category_id": cat, "account_id": shared, "amount": 1})
    pers = storage.save_item({"name": "Apotheke", "kind": "variable", "category_id": cat, "person_id": a, "account_id": own, "amount": 1})

    # Person aus dem HA-Benutzer -> deren Variante und Konto
    res = core.add_transaction_by_name({"betrag": 100, "posten": "Apotheke"}, "A", user_id="user-a")
    row = storage.transaction(res["id"])
    assert row["item_id"] == pers and row["account_id"] == own and res["person"] == "Person A"
    # ohne Zuordnung -> Familie
    res = core.add_transaction_by_name({"betrag": 100, "posten": "APOTHEKE"}, "Tablet", user_id="unbekannt")
    assert storage.transaction(res["id"])["item_id"] == fam and res["person"] == "Familie"
    # Posten-Wort ist ein Bereich -> Einzelausgabe im Bereich, Konto automatisch
    res = core.add_transaction_by_name({"betrag": 2500, "posten": "freizeit", "notiz": "Kino"}, "A", user_id="user-a")
    row = storage.transaction(res["id"])
    assert row["item_id"] is None and row["category_id"] == gift and row["account_id"] == own


def test_names_normalized():
    from custom_components.ha_finance.core import display_name, normalize_name

    assert display_name("Kaffee (ca.)") == "Kaffee"
    assert display_name("Kino  ca.") == "Kino"
    assert normalize_name("Bau und Garten") == normalize_name("bau  UND garten")
    assert normalize_name("Spiele Gutsch.+DLC") == "spiele gutsch +dlc"


def test_unknown_command(core):
    with pytest.raises(ValidationError):
        core.dispatch("drop_tables", {}, Caller("vertraut"))


def test_tax_flag_review_and_export(core, storage):
    cat, _person, acc, item = _seed(storage)
    fixed = storage.save_item({
        "name": "Haftpflicht", "category_id": cat, "interval": 12, "start_month": 3,
        "amount": 9800, "valid_from": "2025-01", "tax": True,
    })
    linked = storage.save_transaction({"date": "2026-02-03", "amount": 5000, "item_id": item})
    single = storage.save_transaction({"date": "2026-02-04", "amount": 1200, "category_id": cat})
    review = core.dispatch("tax_review", {"year": 2026}, TRUSTED)
    assert [i["id"] for i in review["items"]] == [item]  # Haftpflicht ist schon entschieden
    assert [t["id"] for t in review["transactions"]] == [single]
    assert review["counts"]["open"] == 2
    core.dispatch("set_tax", {"kind": "item", "ids": [item], "tax": False}, TRUSTED)
    core.dispatch("set_tax", {"kind": "transaction", "ids": [single], "tax": True}, TRUSTED)
    # Bearbeiten ohne Steuerfeld lässt das Kennzeichen stehen
    storage.save_transaction({"id": single, "date": "2026-02-04", "amount": 1300, "category_id": cat})
    review = core.dispatch("tax_review", {"year": 2026}, TRUSTED)
    assert not review["items"] and not review["transactions"]
    export = core.dispatch("tax_export", {"year": 2026}, TRUSTED)
    assert [(r["source"], r["amount"]) for r in export["rows"]] == [("booking", 1300), ("plan", 9800)]
    assert export["expenses"] == 11100
    assert storage.transaction(linked)["tax"] is None and fixed


def test_import_detects_duplicates_even_after_delete_and_archive(core, storage):
    cat, _person, acc, item = _seed(storage)
    manual = storage.save_transaction({"date": "2026-03-01", "amount": 4250, "item_id": item})
    rows = [
        {"date": "2026-03-03", "amount": 4250, "account_id": acc, "counterparty": "Tankstelle", "item_id": item},
        {"date": "2026-03-05", "amount": 999, "account_id": acc, "counterparty": "Bäcker", "category_id": cat},
        {"date": "2026-03-05", "amount": 999, "account_id": acc, "counterparty": "Bäcker", "category_id": cat},
    ]
    dry = core.dispatch("import_transactions", {"rows": rows}, TRUSTED)
    assert dry["dry_run"] and [r["status"] for r in dry["rows"]] == ["similar", "new", "new"]
    assert dry["rows"][0]["existing"]["id"] == manual
    assert len(storage.transactions(2026)) == 1  # Probelauf schreibt nichts
    rows[0] = {**rows[0], "action": "link", "link_id": manual}
    done = core.dispatch("import_transactions", {"rows": rows, "dry_run": False}, TRUSTED)
    assert done["counts"]["imported"] == 2 and done["counts"]["linked"] == 1
    assert len(storage.transactions(2026)) == 3
    # zweiter Lauf derselben Datei: alles bekannt
    again = core.dispatch("import_transactions", {"rows": rows, "dry_run": False}, TRUSTED)
    assert [r["status"] for r in again["rows"]] == ["duplicate"] * 3
    # gelöscht oder Posten archiviert: bleibt Dublette
    storage.delete_transaction(done["rows"][1]["id"])
    storage.save_item({**next(i for i in storage.snapshot()["items"] if i["id"] == item), "active": False})
    again = core.dispatch("import_transactions", {"rows": rows, "dry_run": False}, TRUSTED)
    assert [r["status"] for r in again["rows"]] == ["duplicate"] * 3
    assert again["rows"][1]["existing"]["state"] == "deleted"
    assert again["rows"][0]["existing"]["item_archived"] is True
    assert len(storage.transactions(2026)) == 2
    # Schlüssel überleben Export und Import
    storage.import_data(storage.export_data())
    again = core.dispatch("import_transactions", {"rows": rows}, TRUSTED)
    assert [r["status"] for r in again["rows"]] == ["duplicate"] * 3


def test_migration_v2_to_v4_keeps_data(tmp_path):
    import sqlite3

    path = tmp_path / "f.db"
    st = Storage(path)
    st.open()
    cat, _p, _a, item = _seed(st)
    st.save_transaction({"date": "2026-01-02", "amount": 100, "category_id": cat})
    st.close()
    conn = sqlite3.connect(path)
    for stmt in (
        "ALTER TABLE items DROP COLUMN tax", "ALTER TABLE transactions DROP COLUMN tax",
        "ALTER TABLE transactions DROP COLUMN counterparty", "ALTER TABLE transactions DROP COLUMN import_key",
        "DROP TABLE import_keys", "ALTER TABLE accounts DROP COLUMN iban", "DROP TABLE import_rules",
        "ALTER TABLE categories DROP COLUMN excluded", "DROP TABLE import_runs", "ALTER TABLE items DROP COLUMN irregular",
        "ALTER TABLE accounts DROP COLUMN parent_id", "PRAGMA user_version = 2",
    ):
        conn.execute(stmt)
    conn.commit()
    conn.close()
    st = Storage(path)
    st.open()
    snap = st.snapshot()
    assert snap["items"][0]["tax"] is None and snap["transactions"][0]["counterparty"] == ""
    st.close()


def test_import_suggestions_rules_and_transfers(core, storage):
    cat, person, acc, tanken = _seed(storage)
    other = storage.save_account({"name": "Konto A", "kind": "private", "iban": "DE02 1203 0000 0000 2020 51"})
    storage.save_account({"name": "Gemeinschaftskonto", "kind": "shared", "id": acc, "iban": "DE89370400440532013000"})
    strom = storage.save_item({"name": "Strom", "category_id": cat, "account_id": acc, "amount": 11200})
    gehalt = storage.save_item({"name": "Gehalt A", "type": "income", "account_id": acc, "amount": 360000})
    rows = [
        {"date": "2026-03-02", "amount": 11900, "account_id": acc, "counterparty": "Stadtwerke", "note": "Abschlag Strom 03/26"},
        {"date": "2026-03-03", "amount": 4210, "account_id": acc, "counterparty": "ARAL Station 4711", "note": ""},
        {"date": "2026-03-04", "amount": 50000, "account_id": acc, "counterparty": "Person A",
         "counterparty_iban": "DE02120300000000202051", "type": "income"},
        {"date": "2026-03-05", "amount": 1999, "account_id": acc, "counterparty": "Buchladen GmbH", "note": "Rechnung 123456"},
    ]
    dry = core.dispatch("import_transactions", {"rows": rows}, TRUSTED)
    sug = [r["suggestion"] for r in dry["rows"]]
    assert sug[0]["source"] == "name" and sug[0]["item_id"] == strom and sug[0]["plan_amount"] == 11200
    assert sug[1]["source"] is None  # "ARAL" kennt noch niemand
    assert sug[2]["source"] == "transfer" and sug[2]["action"] == "skip" and other
    assert sug[3]["source"] is None
    # Freigabe: Tankstelle auf Tanken (mit Regel), Buchladen als Einzelausgabe, Umbuchung überspringen
    rows[0] |= {"item_id": strom}
    rows[1] |= {"item_id": tanken, "remember": True}
    rows[2] |= {"action": "skip"}
    rows[3] |= {"category_id": cat, "tax": True, "remember": True}
    done = core.dispatch("import_transactions", {"rows": rows, "dry_run": False}, TRUSTED)
    assert done["counts"]["imported"] == 3 and done["counts"]["skipped"] == 1
    assert {r["pattern"] for r in storage.rules()} == {"aral station", "buchladen"}
    # nächster Monat: Regel und Verlauf greifen
    nxt = [
        {"date": "2026-04-03", "amount": 3900, "account_id": acc, "counterparty": "ARAL Station 0815"},
        {"date": "2026-04-05", "amount": 2500, "account_id": acc, "counterparty": "Buchladen GmbH"},
        {"date": "2026-04-28", "amount": 360000, "account_id": acc, "counterparty": "Arbeitgeber", "note": "Gehalt A April", "type": "income"},
    ]
    sug = [r["suggestion"] for r in core.dispatch("import_transactions", {"rows": nxt}, TRUSTED)["rows"]]
    assert sug[0]["source"] == "rule" and sug[0]["item_id"] == tanken
    assert sug[1]["source"] == "rule" and sug[1]["category_id"] == cat and sug[1]["tax"] == 1
    assert sug[2]["item_id"] == gehalt and sug[2]["plan_amount"] is None
    # Regeln überleben Export/Import
    storage.import_data(storage.export_data())
    assert len(storage.rules()) == 2


def test_income_actual_replaces_plan(storage):
    from custom_components.ha_finance import analysis

    _cat, _p, acc, _ = _seed(storage)
    gehalt = storage.save_item({"name": "Gehalt", "type": "income", "account_id": acc, "amount": 300000, "valid_from": "2025-01"})
    storage.save_transaction({"date": "2026-02-27", "amount": 310000, "type": "income", "item_id": gehalt})
    res = analysis.analyse(storage.snapshot(), 2026, analysis.MODE_DUE, date(2026, 6, 15))
    assert res["totals"]["income_months"][1] == 310000  # Ist statt Plan, nicht doppelt
    assert res["totals"]["income_months"][2] == 300000


def test_excluded_category_and_import_lines(core, storage):
    import hashlib

    from custom_components.ha_finance import analysis

    cat, _p, acc, item = _seed(storage)
    anlagen = storage.save_category({"name": "Anlagen", "excluded": True})
    lines = "\n".join([
        f"2026-03-02|-4250|Tankstelle|Karte|i{item}|",
        f"2026-03-02|-50000000|Depotbank|Kauf|c{anlagen}|",
        f"2026-03-03|50100000|Depotbank|Verkauf|c{anlagen}|",
        f"2026-03-04|-1999|Buchladen|Fachbuch|c{cat}|1",
        "2026-03-05|-200000|Person B|Umbuchung|s|",
    ])
    data = {"lines": lines, "account_id": acc, "file_name": "konto.csv", "sha1": "falsch"}
    with pytest.raises(ValidationError):
        core.dispatch("import_lines", data, TRUSTED)
    data["sha1"] = hashlib.sha1(lines.encode()).hexdigest()
    res = core.dispatch("import_lines", data, TRUSTED)
    assert res["counts"]["imported"] == 4 and res["counts"]["skipped"] == 1
    again = core.dispatch("import_lines", data, TRUSTED)
    assert again["counts"]["imported"] == 0 and again["counts"]["duplicate"] == 5
    run = core.dispatch("import_runs", {}, TRUSTED)[-1]
    assert run["account_id"] == acc and run["last_date"] == "2026-03-05" and run["imported"] == 4
    res = analysis.analyse(storage.snapshot(), 2026, analysis.MODE_DUE, date(2026, 6, 15))
    out = res["outside"]
    assert (out["expenses"], out["income"], out["count"]) == (50000000, 50100000, 2)
    assert out["months"] == [0, 0, 50000000] + [0] * 9
    assert out["categories"] == [{"id": anlagen, "months": [0, 0, 50000000] + [0] * 9, "income_months": [0, 0, 50100000] + [0] * 9}]
    assert all(c["name"] != "Anlagen" for c in res["categories"])
    assert res["totals"]["months"][2] == 4250 + 1999 and res["totals"]["income_months"][2] == 0


def test_search_and_current_month(core, storage):
    cat, _p, acc, item = _seed(storage)
    storage.save_transaction({"date": "2026-06-03", "amount": 4250, "item_id": item, "counterparty": "ARAL Station"})
    storage.save_transaction({"date": "2026-02-03", "amount": 1999, "category_id": cat, "note": "Fachbuch"})
    assert len(core.dispatch("search", {"q": "aral"}, TRUSTED)) == 1
    assert len(core.dispatch("search", {"q": "19,99"}, TRUSTED)) == 1
    assert core.dispatch("search", {"q": "x"}, TRUSTED) == []
    res = core.dispatch("analysis", {"year": 2026}, TRUSTED)
    assert res["current_month"]["month"] == 6 and res["current_month"]["booked"] == 4250
    assert core.dispatch("analysis", {"year": 2025}, TRUSTED)["current_month"] is None


def test_batch_patch_and_bulk_assign(core, storage):
    cat, _p, acc, tanken = _seed(storage)
    a = storage.save_transaction({"date": "2026-03-01", "amount": 9000, "category_id": cat, "counterparty": "VISA MARKT 123"})
    b = storage.save_transaction({"date": "2026-03-02", "amount": 500, "category_id": cat, "counterparty": "VISA MARKT 123"})
    c = storage.save_transaction({"date": "2026-03-03", "amount": 4200, "category_id": cat, "counterparty": "Gemeinde", "note": "Grundsteuer 2026"})
    res = core.dispatch("batch", {"ops": [
        {"cmd": "save_item", "data": {"name": "Grundsteuer", "category_id": cat, "interval": 3, "amount": 4200, "valid_from": "2026-01"}},
        {"cmd": "bulk_assign", "data": {"match": {"note": "Grundsteuer"}, "target": {"item_id": "$0", "tax": True}}},
        {"cmd": "bulk_assign", "data": {"match": {"counterparty": "MARKT", "min": 4000}, "target": {"item_id": tanken}}},
        {"cmd": "patch_item", "data": {"id": "$0", "fields": {"start_month": 2, "tax": True}}},
    ]}, TRUSTED)["results"]
    new = res[0]["id"]
    assert res[1]["count"] == 1 and res[2]["count"] == 1
    assert storage.transaction(c)["item_id"] == new and storage.transaction(c)["tax"] == 1
    assert storage.transaction(a)["item_id"] == tanken and storage.transaction(b)["item_id"] is None
    item = next(i for i in storage.snapshot()["items"] if i["id"] == new)
    assert item["start_month"] == 2 and item["tax"] == 1 and item["amounts"] == [["2026-01", 4200]]
    with pytest.raises(ValidationError):
        core.dispatch("batch", {"ops": [{"cmd": "delete_item", "data": {"id": new}}]}, TRUSTED)
    with pytest.raises(ValidationError):
        core.dispatch("patch_item", {"id": new, "fields": {"type": "income"}}, TRUSTED)


def test_import_lines_refund_reduces_expense_item(core, storage):
    import hashlib

    from custom_components.ha_finance import analysis

    _cat, _p, acc, tanken = _seed(storage)
    lines = f"2026-03-02|-10000|Shop|Kauf|i{tanken}|\n2026-03-05|2500|Shop|Erstattung|i{tanken}|"
    core.dispatch("import_lines", {"lines": lines, "account_id": acc, "sha1": hashlib.sha1(lines.encode()).hexdigest()}, TRUSTED)
    res = analysis.analyse(storage.snapshot(), 2026, analysis.MODE_DUE, date(2026, 6, 15))
    assert res["totals"]["months"][2] == 7500 and res["totals"]["income_months"][2] == 0


def test_item_transactions_with_open_singles(storage):
    cat, _, _, item = _seed(storage)
    linked = storage.save_transaction({"date": "2026-02-01", "amount": 7000, "item_id": item})
    single = storage.save_transaction({"date": "2026-03-01", "amount": 500, "category_id": cat})
    storage.save_transaction({"date": "2025-03-01", "amount": 500, "category_id": cat})
    res = storage.item_transactions(item, 2026)
    assert [r["id"] for r in res["booked"]] == [linked]
    assert [r["id"] for r in res["singles"]] == [single]


def test_import_refund_becomes_negative_expense_and_rule(core, storage):
    cat, _, acc, _ = _seed(storage)
    rows = [{"date": "2026-03-02", "amount": 8000, "account_id": acc, "counterparty": "Krankenkasse X",
             "type": "income", "category_id": cat}]
    core.dispatch("import_transactions", {"rows": rows, "dry_run": False}, TRUSTED)
    tx = storage.transactions(2026, 3)[0]
    assert tx["type"] == "expense" and tx["amount"] == -8000 and tx["category_id"] == cat
    nxt = [{"date": "2026-04-02", "amount": 5000, "account_id": acc, "counterparty": "Krankenkasse X", "type": "income"}]
    sug = core.dispatch("import_transactions", {"rows": nxt}, TRUSTED)["rows"][0]["suggestion"]
    assert sug["refund"] and sug["category_id"] == cat and sug["source"] == "history"


def test_analysis_hides_categories_and_items(core, storage):
    cat, _, acc, item = _seed(storage)
    other = storage.save_category({"name": "Privat", "color": "#257de0"})
    storage.save_transaction({"date": "2026-02-01", "amount": 7000, "item_id": item})
    storage.save_transaction({"date": "2026-02-02", "amount": 3000, "category_id": other})
    full = core.dispatch("analysis", {"year": 2026, "basis": "actual"}, TRUSTED)
    hidden = core.dispatch("analysis", {"year": 2026, "basis": "actual", "hide_categories": [other]}, TRUSTED)
    assert full["totals"]["months"][1] - hidden["totals"]["months"][1] == 3000
    assert all(c["id"] != other for c in hidden["categories"])
    no_item = core.dispatch("analysis", {"year": 2026, "basis": "actual", "hide_items": [item]}, TRUSTED)
    assert no_item["totals"]["months"][1] == 3000


def test_item_irregular_flag(storage):
    cat, _, _, _ = _seed(storage)
    iid = storage.save_item({"name": "Möbel", "category_id": cat, "kind": "variable", "irregular": True, "amount": 1000})
    assert next(i for i in storage.snapshot()["items"] if i["id"] == iid)["irregular"] is True
    storage.patch_item(iid, {"irregular": False})
    assert next(i for i in storage.snapshot()["items"] if i["id"] == iid)["irregular"] is False


def test_import_transfer_counts_once_as_actual(core, storage):
    _cat, _p, acc, _ = _seed(storage)
    alex = storage.save_account({"name": "Konto Alex", "kind": "private", "iban": "DE02120300000000202051"})
    storage.save_account({"name": "Gemeinschaftskonto", "kind": "shared", "id": acc, "iban": "DE89370400440532013000"})
    plan = storage.save_item({
        "name": "Haushaltsgeld", "type": "transfer", "account_id": alex, "target_account_id": acc, "amount": 150000,
    })
    out_rows = [
        {"date": "2026-03-01", "amount": 150000, "account_id": alex, "counterparty": "Gemeinschaft",
         "counterparty_iban": "DE89370400440532013000"},
        {"date": "2026-03-20", "amount": 20000, "account_id": alex, "counterparty": "Gemeinschaft",
         "counterparty_iban": "DE89370400440532013000"},
    ]
    sug = [r["suggestion"] for r in core.dispatch("import_transactions", {"rows": out_rows}, TRUSTED)["rows"]]
    assert all(s["action"] == "transfer" and s["item_id"] == plan for s in sug)
    rows = [r | {"action": "transfer", "item_id": plan} for r in out_rows]
    done = core.dispatch("import_transactions", {"rows": rows, "dry_run": False}, TRUSTED)
    assert done["counts"]["transfers"] == 2
    item = next(i for i in storage.snapshot()["items"] if i["id"] == plan)
    assert item["overrides"] == {"2026-03": 170000}
    # Gegenseite (Eingang auf dem Gemeinschaftskonto) zählt nicht noch einmal
    in_rows = [{"date": "2026-03-02", "amount": 150000, "type": "income", "account_id": acc,
                "counterparty": "Alex", "counterparty_iban": "DE02120300000000202051"}]
    sug = core.dispatch("import_transactions", {"rows": in_rows}, TRUSTED)["rows"][0]["suggestion"]
    assert sug["action"] == "transfer" and sug["item_id"] == plan
    core.dispatch("import_transactions", {"rows": [in_rows[0] | {"action": "transfer", "item_id": plan}],
                                          "dry_run": False}, TRUSTED)
    item = next(i for i in storage.snapshot()["items"] if i["id"] == plan)
    assert item["overrides"] == {"2026-03": 170000}
    # gleiche Datei noch einmal: alles schon bekannt
    again = core.dispatch("import_transactions", {"rows": out_rows}, TRUSTED)
    assert again["counts"]["duplicate"] == 2
    # Regel auf einen Umbuchungs-Posten (ohne IBAN)
    storage.save_rule({"pattern": "Taschengeld Alex", "item_id": plan})
    sug = core.dispatch("import_transactions", {"rows": [
        {"date": "2026-04-01", "amount": 5000, "account_id": alex, "counterparty": "Taschengeld Alex"},
    ]}, TRUSTED)["rows"][0]["suggestion"]
    assert sug["action"] == "transfer" and sug["item_id"] == plan
    # Umbuchung auf ein fremdes Konto wird abgelehnt
    other = storage.save_account({"name": "Sparkonto"})
    with pytest.raises(ValidationError):
        core.dispatch("import_transactions", {"rows": [
            {"date": "2026-04-02", "amount": 100, "account_id": other, "action": "transfer", "item_id": plan},
        ], "dry_run": False}, TRUSTED)
    # Export/Import behält die Zeilen
    storage.import_data(storage.export_data())
    assert len(storage.import_transfers()) == 3


def test_ocr_rows_match_later_csv_within_days(core, storage):
    cat, _p, acc, _ = _seed(storage)
    ocr = {"date": "2026-05-04", "amount": 2345, "account_id": acc, "counterparty": "REWE Markt", "origin": "ocr",
           "category_id": cat}
    res = core.dispatch("import_transactions", {"rows": [ocr], "dry_run": False}, TRUSTED)
    assert res["counts"]["imported"] == 1 and res["rows"][0]["key"].startswith("ocr:")
    # zweites Bildschirmfoto, Text etwas anders gelesen: ähnlich, nicht neu
    again = core.dispatch("import_transactions", {"rows": [ocr | {"counterparty": "REWE Markt GmbH"}]}, TRUSTED)
    assert again["rows"][0]["status"] == "similar"
    # später das CSV der Bank: anderes Buchungsdatum und Text, wird als schon erfasst erkannt
    csv = {"date": "2026-05-06", "amount": 2345, "account_id": acc, "counterparty": "REWE SAGT DANKE 4711",
           "note": "Kartenzahlung"}
    dry = core.dispatch("import_transactions", {"rows": [csv]}, TRUSTED)
    assert dry["rows"][0]["status"] == "similar"
    link = dry["rows"][0]["existing"]["id"]
    core.dispatch("import_transactions", {"rows": [csv | {"action": "link", "link_id": link}], "dry_run": False}, TRUSTED)
    assert core.dispatch("import_transactions", {"rows": [csv]}, TRUSTED)["rows"][0]["status"] == "duplicate"
    # gewöhnliche CSV-Zeilen bleiben streng (gleicher Tag)
    csv2 = {"date": "2026-05-10", "amount": 999, "account_id": acc, "counterparty": "A"}
    core.dispatch("import_transactions", {"rows": [csv2 | {"category_id": cat}], "dry_run": False}, TRUSTED)
    later = core.dispatch("import_transactions", {"rows": [csv2 | {"date": "2026-05-12", "counterparty": "B"}]}, TRUSTED)
    assert later["rows"][0]["status"] == "new"


# ------------------------------------------------------- Buchung aufteilen
def _split_setup(st: Storage):
    food = st.save_category({"name": "Lebensmittel"})
    home = st.save_category({"name": "Haushalt"})
    kid = st.save_person({"name": "Kind"})
    acc = st.save_account({"name": "Konto Alex", "kind": "private"})
    item = st.save_item({"name": "Supermarkt", "kind": "variable", "category_id": food, "amount": 10000, "valid_from": "2026-01"})
    tx = st.save_transaction({"date": "2026-03-05", "amount": 10000, "category_id": food, "account_id": acc,
                              "counterparty": "VISA REWE MARKT 4711", "import_key": "k1"})
    return food, home, kid, acc, item, tx


def _split(st, tx, parts, **extra):
    old = st.transaction(tx)
    return st.save_transaction({**old, "splits": parts, **extra})


def test_split_counts_parts_in_analysis(core):
    st = core.storage
    food, home, kid, acc, item, tx = _split_setup(st)
    _split(st, tx, [{"amount": 7000, "item_id": item}, {"amount": 3500, "category_id": home, "person_id": kid, "note": "Putzmittel"},
                    {"amount": -500, "category_id": home, "note": "Pfand"}])
    a = core.dispatch("analysis", {"year": 2026, "basis": "actual"}, TRUSTED)
    by = {c["id"]: c["total"] for c in a["categories"]}
    assert (by[food], by[home]) == (7000, 3000)
    assert a["totals"]["expenses_year"] == 10000
    assert {p["id"]: p["total"] for p in a["persons"]}[kid] == 3500
    parts = core.dispatch("transactions", {"year": 2026, "parts": True}, TRUSTED)
    assert [p["amount"] for p in parts] == [7000, 3500, -500]
    assert {p["id"] for p in parts} == {tx} and parts[0]["full_amount"] == 10000
    assert parts[0]["merchant"] == "REWE MARKT"
    raw = core.dispatch("transactions", {"year": 2026}, TRUSTED)
    assert len(raw) == 1 and raw[0]["amount"] == 10000 and len(raw[0]["splits"]) == 3
    assert [t["amount"] for t in st.item_transactions(item, 2026)["booked"]] == [7000]
    assert [t["id"] for t in st.search_transactions("Putzmittel")] == [tx]
    review = core.dispatch("tax_review", {"year": 2026}, TRUSTED)
    assert [(t["id"], t["amount"]) for t in review["transactions"]] == [(tx, 10000)]


def test_split_validation_and_protection(storage):
    food, home, _kid, _acc, item, tx = _split_setup(storage)
    for bad in (
        [{"amount": 10000, "category_id": food}],
        [{"amount": 7000, "category_id": food}, {"amount": 2000, "category_id": home}],
        [{"amount": 7000, "category_id": food}, {"amount": 3000}],
        [{"amount": 10000, "category_id": food}, {"amount": 0, "category_id": home}],
    ):
        with pytest.raises(ValidationError):
            _split(storage, tx, bad)
    assert "splits" not in storage.transaction(tx)
    _split(storage, tx, [{"amount": 4000, "category_id": food}, {"amount": 6000, "category_id": home}])
    row = storage.transaction(tx)
    assert row["category_id"] == home and row["import_key"] == "k1"
    row.pop("splits")
    storage.save_transaction({**row, "note": "neu"})  # Notiz ändern lässt die Teile stehen
    assert len(storage.transaction(tx)["splits"]) == 2
    with pytest.raises(ValidationError):
        storage.save_transaction({**row, "amount": 9000})
    storage.bulk_assign({"counterparty": "REWE"}, {"item_id": item})
    assert storage.transaction(tx)["item_id"] is None
    with pytest.raises(ValidationError):
        storage.delete_category(food)
    _split(storage, tx, [], category_id=food)
    assert "splits" not in storage.transaction(tx) and storage.transaction(tx)["category_id"] == food


def test_split_and_cards_survive_export(storage):
    food, home, _kid, acc, _item, tx = _split_setup(storage)
    card = storage.save_account({"name": "Visa", "kind": "credit", "parent_id": acc})
    _split(storage, tx, [{"amount": 4000, "category_id": food}, {"amount": 6000, "category_id": home}])
    dump = storage.export_data()
    other = Storage(":memory:")
    other.open()
    other.import_data(dump)
    snap = other.snapshot()
    assert [p["amount"] for p in snap["transactions"][0]["splits"]] == [4000, 6000]
    names = {a["id"]: a["name"] for a in snap["accounts"]}
    visa = next(a for a in snap["accounts"] if a["name"] == "Visa")
    assert names[visa["parent_id"]] == "Konto Alex"
    other.close()
    with pytest.raises(ValidationError):
        storage.save_account({"name": "Zweite", "kind": "credit", "parent_id": card})


# ---------------------------------------------------- Kreditkarten am Konto
def test_account_filter_includes_cards(core):
    st = core.storage
    food, home, _kid, acc, _item, tx = _split_setup(st)
    st.delete_transaction(tx)
    internal = st.save_category({"name": "Kreditkarten-Ausgleich", "excluded": 2})
    card = st.save_account({"name": "Visa", "kind": "credit", "parent_id": acc})
    add = lambda day, amount, cat, account, kind="expense": st.save_transaction(  # noqa: E731
        {"date": day, "amount": amount, "category_id": cat, "account_id": account, "type": kind})
    st.save_transaction({"date": "2026-02-01", "amount": 200000, "type": "income", "account_id": acc})
    add("2026-02-03", 5000, food, acc)
    add("2026-02-10", 30000, food, card)
    add("2026-02-20", 10000, home, card)
    add("2026-03-01", 60000, internal, acc)  # Abrechnung: 20000 ohne Einzelumsatz
    add("2026-03-01", 60000, internal, card, "income")

    main = core.dispatch("analysis", {"year": 2026, "basis": "actual", "account": acc}, TRUSTED)
    assert main["totals"]["expenses_year"] == 45000
    assert [(t["label"], t["total"]) for t in main["transfers"]] == [("Karte ohne Umsätze", 20000)]
    assert main["totals"]["balance_year"] == 200000 - 5000 - 60000  # wie auf dem Kontoauszug
    assert [(p["name"], p["total"]) for p in main["account_parts"]] == [("Konto Alex", 5000), ("Visa", 40000)]

    only = core.dispatch("analysis", {"year": 2026, "basis": "actual", "account": card}, TRUSTED)
    assert only["totals"]["expenses_year"] == 40000
    every = core.dispatch("analysis", {"year": 2026, "basis": "actual"}, TRUSTED)
    assert every["totals"]["expenses_year"] == 45000 and every["account_parts"] == []
    for res in (main, every):
        rows = {a["name"]: a for a in res["accounts"]}
        assert rows["Visa"]["parent_id"] == acc
        assert round(rows["Visa"]["expenses"] * 12) == 40000
        assert round(rows["Konto Alex"]["expenses"] * 12) == 45000
        assert round(rows["Konto Alex"]["balance"] * 12) == 135000


def test_migration_puts_named_cards_under_owner(tmp_path):
    path = tmp_path / "alt.db"
    st = Storage(path)
    st.open()
    alex, miri = (st.save_person({"name": n}) for n in ("Alex", "Miri"))
    st.save_account({"name": "Gemeinschaftskonto", "kind": "shared"})
    a = st.save_account({"name": "Konto Alex", "kind": "private", "person_id": alex})
    m = st.save_account({"name": "Konto Miri", "kind": "private"})
    st.save_account({"name": "ING Sparkonto", "kind": "private", "person_id": alex})
    st.save_account({"name": "Amazon Visa", "kind": "private", "person_id": alex})
    st.save_account({"name": "Bank Norwegian Miri", "kind": "private"})
    st.save_account({"name": "Mastercard", "kind": "private"})
    st._c.execute("ALTER TABLE accounts DROP COLUMN parent_id")
    st._c.execute("DROP TABLE transaction_splits")
    st._c.execute("PRAGMA user_version = 9")
    st._c.commit()
    st.close()
    st = Storage(path)
    st.open()
    rows = {r["name"]: (r["kind"], r["parent_id"]) for r in st.snapshot()["accounts"]}
    st.close()
    assert miri and rows["Amazon Visa"] == ("credit", a) and rows["Bank Norwegian Miri"] == ("credit", m)
    assert rows["Mastercard"] == ("private", None) and rows["ING Sparkonto"] == ("private", None)
