// Einstieg: mountFinance(element, { hass, kiosk }) – genutzt vom Sidebar-Panel und von eigenen Kiosk-Seiten.
import { createApp, onBeforeUnmount, onMounted, watch, computed, ref } from "./vendor/vue.esm-browser.prod.js";
import { createStore, errorText } from "./store.js";
import { STYLES } from "./styles.js";
import { Overview } from "./overview.js";
import { YearTable } from "./table.js";
import { ItemList } from "./items.js";
import { ItemEditor } from "./editor.js";
import { TransactionList } from "./transactions.js";
import { SettingsView } from "./settings.js";
import { LockScreen } from "./lock.js";

const VIEWS = [
  { id: "overview", label: "Übersicht", icon: "mdi:chart-bar" },
  { id: "table", label: "Tabelle", icon: "mdi:table" },
  { id: "items", label: "Posten", icon: "mdi:format-list-bulleted" },
  { id: "transactions", label: "Ausgaben", icon: "mdi:cash-plus" },
  { id: "settings", label: "Einstellungen", icon: "mdi:cog-outline" },
];

const Root = {
  components: { Overview, YearTable, ItemList, ItemEditor, TransactionList, SettingsView, LockScreen },
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const fatal = ref("");
    const unlocked = computed(() => s.status && s.status.access === "full");
    const showFilters = computed(() => ["overview", "table"].includes(s.view));
    let idleTimer = null;

    const resetIdle = () => {
      if (!s.kiosk || !unlocked.value) return;
      clearTimeout(idleTimer);
      const minutes = s.status?.kiosk_lock_minutes || 3;
      idleTimer = setTimeout(() => s.lock(), minutes * 60 * 1000);
    };

    onMounted(async () => {
      try {
        await s.loadStatus();
        await s.reload();
        resetIdle();
      } catch (err) {
        fatal.value = errorText(err);
      }
    });
    onBeforeUnmount(() => clearTimeout(idleTimer));

    watch(() => [s.year, s.mode, s.person, s.account], async () => {
      if (!unlocked.value) return;
      try {
        await Promise.all([s.loadAnalysis(), s.loadForecast()]);
      } catch (err) {
        s.notify(errorText(err));
      }
    });
    watch(unlocked, (v) => {
      if (v) resetIdle();
      else s.editor = null;
    });

    const seed = () => s.write("seed_defaults", {}, "Standard-Bereiche angelegt");
    const empty = computed(() => unlocked.value && s.data && !s.data.categories.length && !s.data.items.length);

    return { s, VIEWS, unlocked, showFilters, resetIdle, fatal, seed, empty };
  },
  template: `
  <div class="haf-root" lang="de" :class="{ kiosk: s.kiosk, narrow: s.narrow }" @pointerdown="resetIdle" @keydown="resetIdle">
    <header class="haf-header">
      <ha-menu-button v-if="!s.kiosk && s.narrow" :hass.prop="s.hass" :narrow.prop="s.narrow"></ha-menu-button>
      <h1>Finanzen</h1>
      <template v-if="unlocked && showFilters">
        <div class="year-nav">
          <button class="btn icon" @click="s.year--" aria-label="Vorjahr"><ha-icon icon="mdi:chevron-left"></ha-icon></button>
          <span class="year">{{ s.year }}</span>
          <button class="btn icon" @click="s.year++" aria-label="Folgejahr"><ha-icon icon="mdi:chevron-right"></ha-icon></button>
        </div>
        <div class="seg">
          <button :class="{ on: s.mode === 'spread' }" @click="s.mode = 'spread'" title="Jährliche Kosten auf 12 Monate verteilt">umgelegt</button>
          <button :class="{ on: s.mode === 'due' }" @click="s.mode = 'due'" title="Kosten im Monat der Fälligkeit">Fälligkeit</button>
        </div>
        <select v-model="s.person" aria-label="Person">
          <option :value="null">Alle Personen</option>
          <option value="family">Familie</option>
          <option v-for="p in s.data?.persons || []" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <select v-model="s.account" aria-label="Konto">
          <option :value="null">Alle Konten</option>
          <option v-for="a in s.data?.accounts || []" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select>
      </template>
      <span class="spacer"></span>
      <button v-if="unlocked && (s.kiosk || !s.status.trusted)" class="btn icon" @click="s.lock()" aria-label="Sperren" title="Sperren">
        <ha-icon icon="mdi:lock-outline"></ha-icon>
      </button>
    </header>

    <div v-if="fatal" class="haf-fatal">
      <ha-icon icon="mdi:alert-circle-outline"></ha-icon>
      <div><b>Finanzen nicht erreichbar.</b><br />{{ fatal }}<br /><span class="muted">Ist die Integration „Haushaltsfinanzen“ eingerichtet?</span></div>
    </div>
    <LockScreen v-else-if="s.status && !unlocked" :store="s" />
    <template v-else-if="unlocked">
      <nav class="haf-tabs" role="tablist">
        <button v-for="v in VIEWS" :key="v.id" role="tab" :aria-selected="s.view === v.id" :class="{ on: s.view === v.id }" @click="s.view = v.id">
          <ha-icon :icon="v.icon"></ha-icon><span>{{ v.label }}</span>
        </button>
      </nav>
      <main class="haf-main">
        <div v-if="s.error" class="haf-error">{{ s.error }}</div>
        <section v-if="empty" class="haf-card onboarding">
          <h2>Willkommen</h2>
          <p>Noch keine Daten vorhanden. Du kannst eine Startdatei importieren (Einstellungen → Daten → Import) oder mit Standard-Bereichen beginnen.</p>
          <div class="row wrap">
            <button class="btn primary" @click="s.view = 'settings'">Datei importieren</button>
            <button class="btn" @click="seed">Mit Standard-Bereichen beginnen</button>
          </div>
        </section>
        <template v-if="s.data">
          <Overview v-if="s.view === 'overview'" :store="s" />
          <YearTable v-else-if="s.view === 'table'" :store="s" />
          <ItemList v-else-if="s.view === 'items'" :store="s" />
          <TransactionList v-else-if="s.view === 'transactions'" :store="s" />
          <SettingsView v-else-if="s.view === 'settings'" :store="s" />
        </template>
        <div v-else-if="s.loading" class="muted">Lade …</div>
      </main>
      <ItemEditor v-if="s.editor && s.data" :store="s" />
    </template>
    <div v-if="s.toast" class="haf-toast" role="status"><span>{{ s.toast.text }}</span><button v-if="s.toast.action" class="toast-action" @click="s.runToastAction()">{{ s.toast.action.label }}</button></div>
  </div>`,
};

/**
 * Hängt die Finanz-App in ein Element (eigenes Shadow-DOM).
 * Rückgabe: { setHass(hass), setNarrow(bool), unmount() }
 */
export function mountFinance(el, { hass, kiosk = false, narrow = false } = {}) {
  const root = el.shadowRoot || el.attachShadow({ mode: "open" });
  root.innerHTML = "";
  const style = document.createElement("style");
  style.textContent = STYLES;
  const container = document.createElement("div");
  container.className = "haf-host";
  root.append(style, container);

  const store = createStore({ hass, kiosk });
  store.narrow = narrow;
  const app = createApp(Root, { store });
  app.config.compilerOptions.isCustomElement = (tag) => tag.startsWith("ha-");
  app.config.errorHandler = (err) => {
    console.error("ha_finance:", err);
    store.notify(errorText(err));
  };
  app.mount(container);

  return {
    store,
    setHass(next) {
      store.setHass(next);
    },
    setNarrow(value) {
      store.narrow = !!value;
    },
    unmount() {
      app.unmount();
      root.innerHTML = "";
    },
  };
}
