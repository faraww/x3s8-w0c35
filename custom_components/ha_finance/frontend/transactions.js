// Einzelne Ausgaben: Erfassungsformular (auch Schnellerfassung im Kiosk) und Monatsliste.
import { computed, reactive, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS_LONG, dateLabel, displayName, euro, parseEuro, plain, todayIso } from "./format.js";
import { QuickEntry } from "./quick.js";
import { TxAssign } from "./assign.js";

export const EntryForm = {
  props: {
    store: { type: Object, required: true },
    lists: { type: Object, required: true }, // categories, persons, accounts, variable_items
    quick: { type: Boolean, default: false }, // Schnellerfassung ohne PIN (nur anlegen)
    edit: { type: Object, default: null },
  },
  emits: ["done"],
  setup(props, { emit }) {
    const s = props.store;
    const empty = () => ({
      id: null, type: "expense", amount: "", date: todayIso(), category_id: null, item_id: null,
      person_id: null, account_id: null, note: "", tax: null,
    });
    const form = reactive(empty());
    const error = ref("");
    const busy = ref(false);

    watch(
      () => props.edit,
      (tx) => {
        Object.assign(form, empty());
        if (tx) Object.assign(form, { ...tx, amount: plain(tx.amount) });
      },
      { immediate: true }
    );

    const itemsOfCategory = computed(() =>
      (props.lists.variable_items || []).filter((i) => i.category_id === form.category_id)
    );
    watch(() => form.category_id, () => {
      if (form.item_id && !itemsOfCategory.value.some((i) => i.id === form.item_id)) form.item_id = null;
    });
    watch(() => form.item_id, (id) => {
      const it = (props.lists.variable_items || []).find((i) => i.id === id);
      if (it && !form.id) {
        form.person_id = it.person_id;
        form.account_id = it.account_id;
      }
    });

    const submit = async () => {
      error.value = "";
      const cents = parseEuro(form.amount);
      if (cents === null || cents <= 0) {
        error.value = "Bitte einen Betrag eingeben";
        return;
      }
      if (form.type === "expense" && form.category_id == null) {
        error.value = "Bitte einen Bereich wählen";
        return;
      }
      busy.value = true;
      const payload = {
        id: form.id || undefined, type: form.type, amount: cents, date: form.date,
        category_id: form.category_id, item_id: form.type === "expense" ? form.item_id : null,
        person_id: form.person_id, account_id: form.account_id, note: form.note, tax: form.tax,
      };
      let res;
      if (props.quick) {
        try {
          res = await s.call("quick_add", payload);
          s.notify(`${euro(cents)} erfasst`);
        } catch (err) {
          s.notify(err.message || "Fehler");
        }
      } else {
        res = await s.write("save_transaction", payload, form.id ? "Ausgabe gespeichert" : `${euro(cents)} erfasst`);
      }
      busy.value = false;
      if (res !== undefined) {
        const keep = { date: form.date, person_id: form.person_id, account_id: form.account_id };
        Object.assign(form, empty(), keep);
        emit("done");
      }
    };

    const confirmDelete = ref(false);
    const remove = async () => {
      const res = await s.write("delete_transaction", { id: form.id }, "Eintrag gelöscht");
      if (res !== undefined) emit("done");
    };
    return { s, form, error, busy, submit, itemsOfCategory, confirmDelete, remove };
  },
  template: `
  <form class="haf-entry" @submit.prevent="submit">
    <div class="entry-top">
      <div v-if="!quick" class="seg">
        <button type="button" :class="{ on: form.type === 'expense' }" @click="form.type = 'expense'">Ausgabe</button>
        <button type="button" :class="{ on: form.type === 'income' }" @click="form.type = 'income'">Einnahme</button>
      </div>
      <input class="amount big" v-model="form.amount" inputmode="decimal" placeholder="0,00 €" aria-label="Betrag" />
      <input type="date" v-model="form.date" aria-label="Datum" />
    </div>
    <div v-if="form.type === 'expense'" class="chips" role="group" aria-label="Bereich">
      <button v-for="c in lists.categories" :key="c.id" type="button" class="chip-btn" :class="{ on: form.category_id === c.id }" @click="form.category_id = c.id">
        <span class="dot" :style="{ background: c.color || 'var(--haf-neutral)' }"></span>{{ c.name }}
      </button>
    </div>
    <div class="entry-grid">
      <label v-if="form.type === 'expense' && itemsOfCategory.length">Zählt auf Schätzung
        <select v-model="form.item_id">
          <option :value="null">– nein, Einzelausgabe –</option>
          <option v-for="i in itemsOfCategory" :key="i.id" :value="i.id">{{ i.name }}</option>
        </select>
      </label>
      <label>Für
        <select v-model="form.person_id">
          <option :value="null">Familie</option>
          <option v-for="p in lists.persons" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </label>
      <label>Konto
        <select v-model="form.account_id">
          <option :value="null">–</option>
          <option v-for="a in lists.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select>
      </label>
      <label v-if="!quick">Steuererklärung
        <select v-model="form.tax">
          <option :value="null">{{ form.item_id ? 'wie beim Posten' : 'noch nicht geprüft' }}</option>
          <option :value="1">steuerlich relevant</option>
          <option :value="0">nicht relevant</option>
        </select>
      </label>
      <label class="wide">Notiz<input v-model="form.note" maxlength="300" /></label>
    </div>
    <div v-if="error" class="error">{{ error }}</div>
    <div class="row">
      <template v-if="form.id">
        <button v-if="!confirmDelete" type="button" class="btn text danger" @click="confirmDelete = true">Löschen</button>
        <button v-else type="button" class="btn danger" @click="remove">Wirklich löschen</button>
        <button type="button" class="btn text" @click="$emit('done')">Abbrechen</button>
      </template>
      <span class="spacer"></span>
      <button type="submit" class="btn primary big" :disabled="busy">{{ form.id ? 'Speichern' : 'Erfassen' }}</button>
    </div>
  </form>`,
};

export const TransactionList = {
  components: { EntryForm, QuickEntry, TxAssign },
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const detailed = ref(false);
    const now = new Date();
    const month = ref(s.year === now.getFullYear() ? now.getMonth() + 1 : 12);
    const rows = ref([]);
    const editing = ref(null);
    const confirmId = ref(null);

    const lists = computed(() => {
      const d = s.data || { categories: [], persons: [], accounts: [], items: [] };
      return {
        categories: d.categories,
        persons: d.persons,
        accounts: d.accounts,
        variable_items: d.items.filter((i) => i.kind === "variable" && i.type === "expense" && i.active),
      };
    });

    const load = async () => {
      try {
        rows.value = await s.call("transactions", { year: s.year, month: month.value });
      } catch (err) {
        s.notify(err.message || "Fehler");
      }
    };
    watch(() => [s.year, month.value, s.revision], load, { immediate: true });

    const shift = (d) => {
      let m = month.value + d;
      if (m < 1) {
        s.year -= 1;
        m = 12;
      } else if (m > 12) {
        s.year += 1;
        m = 1;
      }
      month.value = m;
    };
    // Suche über alle Monate
    const query = ref("");
    const found = ref(null);
    let searchTimer = null;
    watch(query, (q) => {
      clearTimeout(searchTimer);
      if (q.trim().length < 2) {
        found.value = null;
        return;
      }
      searchTimer = setTimeout(async () => {
        try {
          found.value = await s.call("search", { q: q.trim() });
        } catch (err) {
          s.notify(err.message || "Fehler");
        }
      }, 300);
    });
    watch(() => s.revision, async () => {
      if (found.value && query.value.trim().length >= 2) found.value = await s.call("search", { q: query.value.trim() });
    });
    const shown = computed(() => found.value || rows.value);
    // letzter Import je Konto
    const imports = ref("");
    const loadImports = async () => {
      try {
        const last = {};
        for (const r of await s.call("import_runs")) if (!last[r.account_id] || r.at > last[r.account_id].at) last[r.account_id] = r;
        imports.value = (s.data?.accounts || []).filter((a) => last[a.id])
          .map((a) => `${a.name} ${dateLabel(last[a.id].at.slice(0, 10))}`).join(" · ");
      } catch (_e) { /* optional */ }
    };
    watch(() => s.revision, loadImports, { immediate: true });
    // Zuordnung direkt in der Liste ändern
    const openId = ref(null);
    const targets = computed(() => {
      const d = s.data || { categories: [], items: [] };
      return d.categories.map((c) => ({
        id: c.id, name: c.name,
        items: d.items.filter((i) => i.active && i.type === "expense" && i.category_id === c.id),
      }));
    });
    const targetOf = (r) => (r.item_id ? `i:${r.item_id}` : r.category_id ? `c:${r.category_id}` : "");
    const reassign = async (r, value) => {
      const [kind, id] = value.split(":");
      const raw = shown.value.find((x) => x.id === r.id);
      await s.write("save_transaction", {
        id: raw.id, date: raw.date, amount: raw.amount, type: raw.type, note: raw.note, person_id: raw.person_id,
        account_id: raw.account_id, item_id: kind === "i" ? Number(id) : null, category_id: kind === "c" ? Number(id) : null,
      }, "Zuordnung geändert");
      openId.value = null;
    };

    const sum = computed(() => shown.value.filter((r) => r.type === "expense").reduce((x, r) => x + r.amount, 0));
    const item = (id) => s.data?.items.find((i) => i.id === id);
    const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
    const dayLabel = (iso) => {
      const [y, m, d] = iso.split("-").map(Number);
      return `${WEEKDAYS[new Date(y, m - 1, d).getDay()]}, ${d}. ${MONTHS_LONG[m - 1]}`;
    };
    // eine Zeile je Buchung: Titel und nur das, was vom Üblichen abweicht
    const view = (r) => {
      const it = item(r.item_id);
      const cat = s.category(r.category_id);
      const name = it ? displayName(it.name) : "";
      const title = r.note || r.counterparty || name || cat?.name || (r.type === "income" ? "Einnahme" : "Ausgabe");
      const sub = r.splits ? [`aufgeteilt: ${r.splits.map((p) => displayName(item(p.item_id)?.name || s.category(p.category_id)?.name || "?")).join(", ")}`] : [];
      if (r.splits) { /* Teile stehen schon da */ } else if (name && name !== title) sub.push(name);
      else if (!name && cat && cat.name !== title) sub.push(cat.name);
      if (r.counterparty && r.counterparty !== title) sub.push(r.counterparty);
      if (r.person_id != null) sub.push(s.personName(r.person_id));
      const tax = r.tax ?? it?.tax ?? null;
      return { ...r, title, sub: sub.join(" · "), color: cat?.color, taxed: tax === 1 };
    };
    const days = computed(() => {
      const groups = [];
      for (const r of shown.value) {
        let g = groups[groups.length - 1];
        if (!g || g.date !== r.date) groups.push((g = { date: r.date, label: dayLabel(r.date), rows: [], sum: 0 }));
        g.rows.push(view(r));
        if (r.type === "expense") g.sum += r.amount;
      }
      return groups;
    });

    const edit = (r) => {
      editing.value = shown.value.find((x) => x.id === r.id);
      detailed.value = true;
    };
    const closeForm = () => {
      editing.value = null;
      detailed.value = false;
    };

    return { s, month, rows, shown, query, found, imports, openId, targets, targetOf, reassign, displayName, days, editing, detailed, edit, closeForm, lists, shift, sum, MONTHS_LONG, euro };
  },
  template: `
  <div class="haf-tx">
    <section class="haf-card">
      <header>
        <h2>{{ editing ? 'Eintrag bearbeiten' : detailed ? 'Einnahme oder Ausgabe mit Details' : 'Ausgabe erfassen' }}</h2>
        <button v-if="!detailed" class="btn text" @click="detailed = true">Einnahme / mit Details</button>
        <button v-else class="btn text" @click="closeForm">Zur Schnellerfassung</button>
      </header>
      <QuickEntry v-if="!detailed" :store="s" @saved="s.reload()" />
      <EntryForm v-else :store="s" :lists="lists" :edit="editing" @done="closeForm" />
    </section>
    <section class="haf-card">
      <header>
        <div class="month-nav">
          <button class="btn icon" @click="shift(-1)" aria-label="Vormonat"><ha-icon icon="mdi:chevron-left"></ha-icon></button>
          <h2>{{ MONTHS_LONG[month - 1] }} {{ s.year }}</h2>
          <button class="btn icon" @click="shift(1)" aria-label="Folgemonat"><ha-icon icon="mdi:chevron-right"></ha-icon></button>
        </div>
        <span class="muted">{{ shown.length }} {{ found ? 'Treffer' : 'Einträge' }} · {{ euro(sum) }}</span>
        <button class="btn" @click="s.importOpen = true"><ha-icon icon="mdi:bank-transfer-in"></ha-icon>Kontoauszug importieren</button>
      </header>
      <input class="tx-search" type="search" v-model="query" placeholder="Alle Monate durchsuchen: Gegenpartei, Notiz oder Betrag" />
      <p v-if="imports" class="muted small tx-imports"><ha-icon icon="mdi:bank-transfer-in"></ha-icon>Zuletzt importiert: {{ imports }}</p>
      <template v-for="d in days" :key="d.date">
        <div class="tx-day"><span>{{ d.label }}<template v-if="found"> {{ d.date.slice(0, 4) }}</template></span><span class="num">{{ euro(d.sum) }}</span></div>
        <template v-for="r in d.rows" :key="r.id">
        <button class="tx-row" :class="{ open: openId === r.id }" @click="openId = openId === r.id ? null : r.id">
          <span class="dot" :style="{ background: r.color || 'var(--haf-neutral)' }"></span>
          <span class="tx-main"><span class="tx-title">{{ r.title }}</span><span v-if="r.sub" class="tx-sub">{{ r.sub }}</span></span>
          <ha-icon v-if="r.taxed" class="tx-tax" icon="mdi:file-document-check-outline" title="steuerlich relevant"></ha-icon>
          <span class="num strong" :class="{ income: r.type === 'income' }">{{ r.type === 'income' ? '+' : '' }}{{ euro(r.amount) }}</span>
          <ha-icon class="row-edit" icon="mdi:pencil-outline" title="Zuordnung ändern"></ha-icon>
        </button>
        <div v-if="openId === r.id" class="tx-inline">
          <TxAssign v-if="!r.splits" :store="s" :tx="shown.find((x) => x.id === r.id)" @done="openId = null" />
          <span v-if="r.note && r.note !== r.title" class="muted small tx-note">{{ r.note }}</span>
          <button class="btn" @click="s.openTx(r.id)">{{ r.splits ? 'Aufteilung ändern' : 'Aufteilen' }}</button>
          <button class="btn text" @click="edit(r)">Alle Details …</button>
        </div>
        </template>
      </template>
      <p v-if="!shown.length" class="muted">{{ found ? 'Keine Treffer.' : 'Keine Buchungen in diesem Monat.' }}</p>
    </section>
  </div>`,
};
