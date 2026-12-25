// Zentraler Zustand und Websocket-Zugriff.
import { reactive, markRaw } from "./vendor/vue.esm-browser.prod.js";

export function createStore({ hass, kiosk }) {
  const now = new Date();
  const store = reactive({
    hass: markRaw(hass || {}),
    kiosk: !!kiosk,
    narrow: false,
    status: null,
    token: null,
    view: "overview",
    year: now.getFullYear(),
    month: null, // 1-12: Übersicht für einen Monat, null: ganzes Jahr
    mode: "spread",
    basis: "plan", // plan: Buchungen und sonst Plan/Prognose; actual: nur Buchungen
    person: null,
    account: null,
    data: null,
    analysis: null,
    forecast: null,
    loading: false,
    error: "",
    toast: null,
    focusCategory: null,
    itemFilter: null,
    txOpen: null, // ID der Buchung im Buchungsfenster
    editor: null, // { item } für den Posten-Editor
    importOpen: false,
    settingsTab: "general", // general | tax
    revision: 0,
    hideCats: [], // in der Auswertung ausgeblendete Bereiche (je Gerät gemerkt)
    hideItems: [], // ausgeblendete Posten
  });
  try {
    const saved = JSON.parse(localStorage.getItem("haf-hidden") || "{}");
    store.hideCats = Array.isArray(saved.cats) ? saved.cats : [];
    store.hideItems = Array.isArray(saved.items) ? saved.items : [];
  } catch (_e) { /* ohne Speicher: nichts ausgeblendet */ }
  store.setHidden = (cats, items) => {
    store.hideCats = [...new Set(cats)];
    store.hideItems = [...new Set(items)];
    try {
      localStorage.setItem("haf-hidden", JSON.stringify({ cats: store.hideCats, items: store.hideItems }));
    } catch (_e) { /* egal */ }
  };
  store.toggleHiddenCat = (id) => store.setHidden(
    store.hideCats.includes(id) ? store.hideCats.filter((x) => x !== id) : [...store.hideCats, id], store.hideItems);
  store.toggleHiddenItem = (id) => store.setHidden(
    store.hideCats, store.hideItems.includes(id) ? store.hideItems.filter((x) => x !== id) : [...store.hideItems, id]);

  let toastTimer = null;
  /** Meldung unten; optional mit Aktion { label, run } (z. B. Rückgängig). */
  store.notify = (text, action = null) => {
    store.toast = { text, action: action ? markRaw(action) : null };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (store.toast = null), action ? 6000 : 3500);
  };
  store.runToastAction = async () => {
    const action = store.toast?.action;
    store.toast = null;
    if (action) await action.run();
  };

  store.setHass = (hass) => {
    store.hass = markRaw(hass);
  };

  store.call = async (cmd, data = {}) => {
    try {
      return await store.hass.callWS({
        type: `ha_finance/${cmd}`,
        token: store.token,
        kiosk: store.kiosk,
        data,
      });
    } catch (err) {
      if (err && err.code === "locked" && cmd !== "unlock") {
        store.token = null;
        if (store.status) store.status = { ...store.status, access: store.status.quick_entry_without_pin ? "quick" : "none" };
      }
      throw err;
    }
  };

  store.loadStatus = async () => {
    store.status = await store.call("status");
    return store.status;
  };

  store.unlock = async (pin) => {
    const res = await store.call("unlock", { pin });
    store.token = res.token;
    await store.loadStatus();
    await store.reload();
  };

  store.lock = async () => {
    try {
      await store.call("lock");
    } catch (_e) {
      /* egal */
    }
    store.token = null;
    store.data = null;
    store.analysis = null;
    await store.loadStatus();
  };

  store.unlocked = () => store.status && store.status.access === "full";

  store.loadData = async () => {
    store.data = await store.call("data");
  };

  store.loadAnalysis = async () => {
    store.analysis = await store.call("analysis", {
      year: store.year,
      mode: store.mode,
      person: store.person,
      account: store.account,
      basis: store.basis,
      hide_categories: store.hideCats,
      hide_items: store.hideItems,
    });
  };

  store.loadForecast = async () => {
    store.forecast = await store.call("forecast", {
      mode: store.mode,
      person: store.person,
      account: store.account,
      hide_categories: store.hideCats,
      hide_items: store.hideItems,
    });
  };

  store.reload = async () => {
    if (!store.unlocked()) return;
    store.loading = true;
    store.error = "";
    try {
      await Promise.all([store.loadData(), store.loadAnalysis(), store.loadForecast()]);
      store.revision += 1;
    } catch (err) {
      store.error = errorText(err);
    } finally {
      store.loading = false;
    }
  };

  /** Schreibender Befehl mit anschließendem Neuladen und Meldung. */
  store.write = async (cmd, data, message) => {
    try {
      const res = await store.call(cmd, data);
      if (message) store.notify(message);
      await store.reload();
      return res;
    } catch (err) {
      store.notify(errorText(err));
      return undefined; // Aufrufer erkennt Fehler an undefined
    }
  };

  // Nachschlagen
  store.category = (id) => store.data?.categories.find((c) => c.id === id);
  store.personName = (id) => (id == null ? "Familie" : store.data?.persons.find((p) => p.id === id)?.name || "?");
  // Farbe einer Person: eigene Farbe, sonst feste Palette nach Reihenfolge; Familie in der Akzentfarbe
  const PERSON_PALETTE = ["#7FA3D1", "#D98C7A", "#B58FD1", "#8DB596", "#D1B36F", "#6FB7C4"];
  store.personColor = (id) => {
    if (id == null || id === "family") return "var(--haf-accent)";
    const list = store.data?.persons || [];
    const p = list.find((x) => x.id === id);
    if (p?.color) return p.color;
    const uncolored = list.filter((x) => !x.color);
    const i = uncolored.findIndex((x) => x.id === id);
    return PERSON_PALETTE[(i < 0 ? list.length : i) % PERSON_PALETTE.length];
  };
  // Kreditkarten hängen am Konto, von dem sie abgebucht werden
  store.cardsOf = (id) => (store.data?.accounts || []).filter((a) => id != null && a.parent_id === id);
  /** Konten in Reihenfolge, Karten direkt unter ihrem Konto: [{ ...konto, label }] für Auswahllisten. */
  store.accountTree = () => (store.data?.accounts || []).filter((a) => a.parent_id == null).flatMap((a) => {
    const cards = store.cardsOf(a.id);
    return [{ ...a, label: cards.length ? `${a.name} (mit Karten)` : a.name }, ...cards.map((c) => ({ ...c, label: `\u2003${c.name}` }))];
  });
  /** Gehört das Konto zum Kontofilter (Konto selbst oder eine seiner Karten)? */
  store.inAccount = (id, filter) => filter == null || id === filter || store.cardsOf(filter).some((c) => c.id === id);
  store.openTx = (id) => { store.txOpen = id; };
  store.isCashAccount = (id) => !!store.data?.accounts.some((a) => a.id === id && a.kind === "cash");
  store.accountName = (id) => (id == null ? "–" : store.data?.accounts.find((a) => a.id === id)?.name || "?");

  return store;
}

export function errorText(err) {
  if (!err) return "Unbekannter Fehler";
  if (typeof err === "string") return err;
  return err.message || err.code || "Unbekannter Fehler";
}
