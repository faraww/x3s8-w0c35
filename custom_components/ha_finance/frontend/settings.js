// Einstellungen: Bereiche, Personen, Konten, Import/Export.
import { onMounted, ref } from "./vendor/vue.esm-browser.prod.js";
import { dateLabel, downloadBlob, todayIso } from "./format.js";
import { TaxView } from "./tax.js";

const PALETTE = [
  "#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647",
  "#00a3bf", "#b5651d", "#9b3fc4", "#6b8e23",
];

export const SettingsView = {
  components: { TaxView },
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const lastImport = ref({});
    const newCat = ref("");
    const newPerson = ref("");
    const newAccount = ref({ name: "", kind: "shared" });
    const importFile = ref(null);
    const importPayload = ref(null);
    const confirmDelete = ref(null);
    const haUsers = ref([]);
    const rules = ref([]);
    const loadRules = async () => {
      try {
        rules.value = await s.call("rules");
      } catch (_e) {
        rules.value = [];
      }
    };
    const loadRuns = async () => {
      try {
        const map = {};
        for (const r of await s.call("import_runs")) {
          if (!map[r.account_id] || r.at > map[r.account_id].at) map[r.account_id] = r;
        }
        lastImport.value = map;
      } catch (_e) { /* optional */ }
    };
    const importInfo = (a) => {
      const r = lastImport.value[a.id];
      return r ? `zuletzt importiert am ${dateLabel(r.at.slice(0, 10))}, Buchungen bis ${dateLabel(r.last_date)}` : "noch kein Kontoauszug importiert";
    };
    onMounted(async () => {
      loadRules();
      loadRuns();
      try {
        haUsers.value = await s.call("users");
      } catch (_e) {
        haUsers.value = [];
      }
    });
    const removeRule = async (r) => {
      await s.write("delete_rule", { id: r.id }, "Regel gelöscht");
      loadRules();
    };
    const ruleTarget = (r) => {
      if (r.action === "skip") return "überspringen";
      const item = s.data.items.find((i) => i.id === r.item_id);
      return item ? item.name : `Einzelausgabe · ${s.category(r.category_id)?.name || "?"}`;
    };

    const saveCat = (c) => s.write("save_category", c, "Bereich gespeichert");
    const addCat = async () => {
      if (!newCat.value.trim()) return;
      const n = s.data.categories.length;
      const res = await s.write("save_category", { name: newCat.value, color: n < PALETTE.length ? PALETTE[n] : "#9c9c9c", sort: n }, "Bereich angelegt");
      if (res !== undefined) newCat.value = "";
    };
    const moveCat = async (c, dir) => {
      const list = [...s.data.categories];
      const i = list.findIndex((x) => x.id === c.id);
      const j = i + dir;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      for (let k = 0; k < list.length; k++) {
        if (list[k].sort !== k) await s.call("save_category", { ...list[k], sort: k });
      }
      await s.reload();
    };
    const del = async (cmd, id, msg) => {
      await s.write(cmd, { id }, msg);
      confirmDelete.value = null;
    };

    const savePerson = (p) => s.write("save_person", p, "Person gespeichert");
    const addPerson = async () => {
      if (!newPerson.value.trim()) return;
      const res = await s.write("save_person", { name: newPerson.value, sort: s.data.persons.length }, "Person angelegt");
      if (res !== undefined) newPerson.value = "";
    };
    const saveAccount = (a) => s.write("save_account", a, "Konto gespeichert");
    const addAccount = async () => {
      if (!newAccount.value.name.trim()) return;
      const res = await s.write("save_account", { ...newAccount.value, sort: s.data.accounts.length }, "Konto angelegt");
      if (res !== undefined) newAccount.value = { name: "", kind: "shared" };
    };

    const exportData = async () => {
      try {
        const data = await s.call("export");
        downloadBlob(`haushaltsfinanzen_${todayIso()}.json`, new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
      } catch (err) {
        s.notify(err.message || "Export fehlgeschlagen");
      }
    };
    const pickFile = async (ev) => {
      const file = ev.target.files[0];
      importPayload.value = null;
      if (!file) return;
      try {
        const payload = JSON.parse(await file.text());
        if (payload.format !== "ha_finance") throw new Error("Keine Haushaltsfinanzen-Datei");
        importPayload.value = { name: file.name, payload, items: (payload.items || []).length, categories: (payload.categories || []).length };
      } catch (err) {
        s.notify(err.message || "Datei nicht lesbar");
      }
    };
    const runImport = async () => {
      const res = await s.write("import", { payload: importPayload.value.payload }, "Daten importiert");
      if (res !== undefined) {
        importPayload.value = null;
        if (importFile.value) importFile.value.value = "";
      }
    };

    return {
      s, newCat, addCat, saveCat, moveCat, del, confirmDelete, newPerson, addPerson, savePerson,
      newAccount, addAccount, saveAccount, rules, removeRule, ruleTarget, importInfo, exportData, pickFile, runImport, importPayload, importFile, haUsers,
    };
  },
  template: `
  <div class="haf-settings">
    <div class="seg">
      <button :class="{ on: s.settingsTab === 'general' }" @click="s.settingsTab = 'general'">Allgemein</button>
      <button :class="{ on: s.settingsTab === 'tax' }" @click="s.settingsTab = 'tax'">Steuer</button>
    </div>
    <TaxView v-if="s.settingsTab === 'tax'" :store="s" />
    <template v-else>
    <section class="haf-card">
      <header><h2>Bereiche</h2></header>
      <div v-for="(c, i) in s.data.categories" :key="c.id" class="set-row">
        <input type="color" :value="c.color || '#9c9c9c'" @change="saveCat({ ...c, color: $event.target.value })" aria-label="Farbe" />
        <input :value="c.name" @change="saveCat({ ...c, name: $event.target.value })" aria-label="Name" />
        <input class="icon-input" :value="c.icon || ''" placeholder="mdi:…" @change="saveCat({ ...c, icon: $event.target.value })" aria-label="Symbol" />
        <select :value="c.excluded || 0" @change="saveCat({ ...c, excluded: +$event.target.value })" aria-label="Auswertung" title="Nicht auswerten: zählt nicht als Ausgabe, z. B. Anlagen. Ausgleich: Geld wandert nur zwischen eigenen Konten, z. B. Kreditkartenabrechnung">
          <option :value="0">auswerten</option>
          <option :value="1">nicht auswerten</option>
          <option :value="2">Ausgleich eigener Konten</option>
        </select>
        <button class="btn icon" :disabled="i === 0" @click="moveCat(c, -1)" aria-label="nach oben"><ha-icon icon="mdi:arrow-up"></ha-icon></button>
        <button class="btn icon" :disabled="i === s.data.categories.length - 1" @click="moveCat(c, 1)" aria-label="nach unten"><ha-icon icon="mdi:arrow-down"></ha-icon></button>
        <button v-if="confirmDelete !== 'c' + c.id" class="btn icon" @click="confirmDelete = 'c' + c.id" aria-label="Löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
        <button v-else class="btn danger" @click="del('delete_category', c.id, 'Bereich gelöscht')">Löschen</button>
      </div>
      <form class="inline-form" @submit.prevent="addCat"><input v-model="newCat" placeholder="Neuer Bereich" /><button class="btn" type="submit">Anlegen</button></form>
      <p class="muted small">Die Farbe erscheint im Monatsverlauf und in den Kacheln. Bis zu 12 Bereiche bekommen automatisch eine eigene Farbe.</p>
    </section>

    <section class="haf-card">
      <header><h2>Personen</h2><span class="muted">„Familie“ gibt es immer</span></header>
      <div v-for="p in s.data.persons" :key="p.id" class="set-row">
        <input type="color" :value="p.color || '#7fa3d1'" @change="savePerson({ ...p, color: $event.target.value })" aria-label="Farbe" title="Farbe in den Diagrammen" />
        <input :value="p.name" @change="savePerson({ ...p, name: $event.target.value })" aria-label="Name" />
        <select v-if="haUsers.length" :value="p.ha_user_id || ''" @change="savePerson({ ...p, ha_user_id: $event.target.value || null })" aria-label="HA-Benutzer">
          <option value="">– kein HA-Benutzer –</option>
          <option v-for="u in haUsers" :key="u.id" :value="u.id">{{ u.name }}</option>
        </select>
        <button v-if="confirmDelete !== 'p' + p.id" class="btn icon" @click="confirmDelete = 'p' + p.id" aria-label="Löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
        <button v-else class="btn danger" @click="del('delete_person', p.id, 'Person gelöscht')">Löschen</button>
      </div>
      <form class="inline-form" @submit.prevent="addPerson"><input v-model="newPerson" placeholder="Neue Person" /><button class="btn" type="submit">Anlegen</button></form>
      <p class="muted small">Mit zugeordnetem HA-Benutzer ist die Person bei der Schnellerfassung vorausgewählt. Geräte ohne Zuordnung (z. B. Wandtablets) erfassen für „Familie“.</p>
    </section>

    <section class="haf-card">
      <header><h2>Konten</h2></header>
      <template v-for="a in s.accountTree()" :key="a.id">
      <div class="set-row account" :class="{ card: a.parent_id != null }">
        <input :value="a.name" @change="saveAccount({ ...a, name: $event.target.value })" aria-label="Name" />
        <select :value="a.kind" @change="saveAccount({ ...a, kind: $event.target.value })" aria-label="Art">
          <option value="shared">gemeinsam</option><option value="private">privat</option><option value="credit">Kreditkarte</option><option value="cash">Bargeld</option>
        </select>
        <select v-if="a.kind === 'credit'" :value="a.parent_id ?? ''" @change="saveAccount({ ...a, parent_id: $event.target.value ? Number($event.target.value) : null })" aria-label="Wird abgebucht von">
          <option value="">– abgebucht von –</option>
          <option v-for="x in s.data.accounts.filter((x) => x.kind === 'shared' || x.kind === 'private')" :key="x.id" :value="x.id">von {{ x.name }}</option>
        </select>
        <input v-else class="iban-input" :value="a.iban || ''" placeholder="IBAN" @change="saveAccount({ ...a, iban: $event.target.value })" aria-label="IBAN" />
        <select :value="a.person_id ?? ''" @change="saveAccount({ ...a, person_id: $event.target.value ? Number($event.target.value) : null })" aria-label="Inhaber">
          <option value="">– Inhaber –</option>
          <option v-for="p in s.data.persons" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <button v-if="confirmDelete !== 'a' + a.id" class="btn icon" @click="confirmDelete = 'a' + a.id" aria-label="Löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
        <button v-else class="btn danger" @click="del('delete_account', a.id, 'Konto gelöscht')">Löschen</button>
      </div>
      <div class="muted small acc-import"><ha-icon icon="mdi:bank-transfer-in"></ha-icon>{{ importInfo(a) }}</div>
      </template>
      <form class="inline-form" @submit.prevent="addAccount">
        <input v-model="newAccount.name" placeholder="Neues Konto" />
        <select v-model="newAccount.kind"><option value="shared">gemeinsam</option><option value="private">privat</option><option value="credit">Kreditkarte</option><option value="cash">Bargeld</option></select>
        <button class="btn" type="submit">Anlegen</button>
      </form>
      <p class="muted small">Kreditkarten stehen unter dem Konto, von dem sie abgebucht werden, und zählen beim Kontofilter mit. Die Kartenabrechnung zählt dann nur noch,
        soweit ihre einzelnen Umsätze fehlen. Dazu gehört die Abrechnung in einen Bereich mit „Ausgleich eigener Konten“.</p>
    </section>

    <section class="haf-card">
      <header><h2>Zuordnungsregeln</h2><span class="muted">{{ rules.length }}</span></header>
      <div v-for="r in rules" :key="r.id" class="list-row">
        <span><b>{{ r.pattern }}</b> → {{ ruleTarget(r) }}<span v-if="r.tax === 1" class="tag tax">Steuer</span></span>
        <button class="btn icon" @click="removeRule(r)" aria-label="Regel löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
      </div>
      <p class="muted small">Regeln entstehen beim Kontoimport, wenn du eine Zuordnung änderst und „Regel“ angehakt lässt. Sie gelten für Gegenparteien, die den Text enthalten.
        Mit eingetragener IBAN erkennt der Import Umbuchungen zwischen euren Konten.</p>
    </section>

    <section class="haf-card">
      <header><h2>Daten</h2></header>
      <div class="row wrap"><button class="btn primary" @click="s.importOpen = true"><ha-icon icon="mdi:bank-transfer-in"></ha-icon>Kontoauszug importieren (CSV oder Bildschirmfotos)</button></div>
      <template v-if="!s.kiosk">
      <div class="row wrap">
        <button class="btn" @click="exportData"><ha-icon icon="mdi:download"></ha-icon>Export (JSON)</button>
        <label class="btn file"><ha-icon icon="mdi:upload"></ha-icon>Import …<input ref="importFile" type="file" accept=".json,application/json" @change="pickFile" hidden /></label>
      </div>
      <div v-if="importPayload" class="confirm-box">
        <p><b>{{ importPayload.name }}</b>: {{ importPayload.categories }} Bereiche, {{ importPayload.items }} Posten.
          Der Import <b>ersetzt alle vorhandenen Daten</b>. Vorher exportieren, falls du sie behalten willst.</p>
        <div class="row"><button class="btn text" @click="importPayload = null">Abbrechen</button><button class="btn danger" @click="runImport">Alle Daten ersetzen</button></div>
      </div>
      <p class="muted small">Die Datenbank liegt in <code>/config/ha_finance/finance.db</code> und ist Teil der Home-Assistant-Sicherung.
        PIN und Benutzer ohne PIN stellst du unter Einstellungen → Geräte &amp; Dienste → Haushaltsfinanzen → Konfigurieren ein.</p>
      </template>
      <p class="muted small">Version {{ s.status?.version }}</p>
    </section>
    </template>
  </div>`,
};
