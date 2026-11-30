// Einzelne Ausgaben: Erfassungsformular (auch Schnellerfassung im Kiosk) und Monatsliste.
import { computed, reactive, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS_LONG, dateLabel, euro, parseEuro, plain, todayIso } from "./format.js";
import { QuickEntry } from "./quick.js";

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
      person_id: null, account_id: null, note: "",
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
        person_id: form.person_id, account_id: form.account_id, note: form.note,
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

    return { s, form, error, busy, submit, itemsOfCategory };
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
      <label class="wide">Notiz<input v-model="form.note" maxlength="300" /></label>
    </div>
    <div v-if="error" class="error">{{ error }}</div>
    <div class="row">
      <button v-if="form.id" type="button" class="btn text" @click="$emit('done')">Abbrechen</button>
      <span class="spacer"></span>
      <button type="submit" class="btn primary big" :disabled="busy">{{ form.id ? 'Speichern' : 'Erfassen' }}</button>
    </div>
  </form>`,
};

export const TransactionList = {
  components: { EntryForm, QuickEntry },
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
    const sum = computed(() => rows.value.filter((r) => r.type === "expense").reduce((x, r) => x + r.amount, 0));
    const itemName = (id) => s.data?.items.find((i) => i.id === id)?.name;
    const remove = async (r) => {
      await s.write("delete_transaction", { id: r.id }, "Ausgabe gelöscht");
      confirmId.value = null;
    };

    const edit = (r) => {
      editing.value = r;
      detailed.value = true;
    };
    const closeForm = () => {
      editing.value = null;
      detailed.value = false;
    };

    return { s, month, rows, editing, detailed, edit, closeForm, lists, shift, sum, itemName, remove, confirmId, MONTHS_LONG, euro, dateLabel };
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
        <span class="muted">{{ rows.length }} Einträge · {{ euro(sum) }}</span>
      </header>
      <div v-for="r in rows" :key="r.id" class="tx-row">
        <span class="dot" :style="{ background: s.category(r.category_id)?.color || 'var(--haf-neutral)' }"></span>
        <div class="tx-main">
          <div>{{ r.note || itemName(r.item_id) || s.category(r.category_id)?.name || (r.type === 'income' ? 'Einnahme' : 'Ausgabe') }}</div>
          <div class="post-meta">{{ dateLabel(r.date) }} · {{ s.category(r.category_id)?.name || '–' }}<template v-if="r.item_id"> · {{ itemName(r.item_id) }}</template> · {{ s.personName(r.person_id) }}<template v-if="r.account_id"> · {{ s.accountName(r.account_id) }}</template><template v-if="r.created_by"> · {{ r.created_by }}</template></div>
        </div>
        <span class="num strong" :class="{ income: r.type === 'income' }">{{ r.type === 'income' ? '+' : '' }}{{ euro(r.amount) }}</span>
        <button class="btn icon" @click="edit(r)" aria-label="Bearbeiten"><ha-icon icon="mdi:pencil-outline"></ha-icon></button>
        <button v-if="confirmId !== r.id" class="btn icon" @click="confirmId = r.id" aria-label="Löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
        <button v-else class="btn danger" @click="remove(r)">Löschen</button>
      </div>
      <p v-if="!rows.length" class="muted">Keine Einzelausgaben in diesem Monat.</p>
    </section>
  </div>`,
};
