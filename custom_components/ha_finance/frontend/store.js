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
    mode: "spread",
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
    editor: null, // { item } für den Posten-Editor
    revision: 0,
  });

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
    });
  };

  store.loadForecast = async () => {
    store.forecast = await store.call("forecast", {
      mode: store.mode,
      person: store.person,
      account: store.account,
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
  store.accountName = (id) => (id == null ? "–" : store.data?.accounts.find((a) => a.id === id)?.name || "?");

  return store;
}

export function errorText(err) {
  if (!err) return "Unbekannter Fehler";
  if (typeof err === "string") return err;
  return err.message || err.code || "Unbekannter Fehler";
}
