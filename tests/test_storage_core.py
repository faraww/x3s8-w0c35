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


def test_fixed_item_cannot_get_actuals(storage):
    cat, _, _, _ = _seed(storage)
    fixed = storage.save_item({"name": "Miete", "category_id": cat, "amount": 100000})
    with pytest.raises(ValidationError):
        storage.save_transaction({"date": "2026-02-01", "amount": 100, "item_id": fixed})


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
    lists = core.dispatch("quick_data", {}, guest)
    assert lists["variable_items"][0]["id"] == item
    assert "amounts" not in lists["variable_items"][0]
    core.dispatch("quick_add", {"amount": 4000, "category_id": cat}, guest)
    assert storage.transactions(2026, 6)[0]["created_by"] == "Tablet"
    with pytest.raises(AccessDenied):
        core.dispatch("analysis", {}, guest)
    with pytest.raises(AccessDenied):
        core.dispatch("delete_transaction", {"id": 1}, guest)


def test_writes_notify_and_log(core):
    calls = []
    core.listeners.append(lambda: calls.append(1))
    core.dispatch("seed_defaults", {}, Caller("vertraut"))
    assert calls == [1]
    with pytest.raises(ValidationError):
        core.dispatch("seed_defaults", {}, Caller("vertraut"))


def test_service_by_name(core, storage):
    _seed(storage)
    tx = core.add_transaction_by_name({"betrag": 5500, "bereich": "auto", "posten": "Tanken", "person": "Kind"}, "Erwachsener")
    row = storage.transactions(2026, 6)[0]
    assert row["id"] == tx and row["source"] == "service" and row["item_id"] is not None
    with pytest.raises(ValidationError):
        core.add_transaction_by_name({"betrag": 1, "bereich": "Unbekannt"}, None)


def test_unknown_command(core):
    with pytest.raises(ValidationError):
        core.dispatch("drop_tables", {}, Caller("vertraut"))
