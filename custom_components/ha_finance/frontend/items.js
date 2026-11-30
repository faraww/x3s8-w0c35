// Posten-Liste mit schneller Betragsanpassung.
import { computed, ref, reactive } from "./vendor/vue.esm-browser.prod.js";
import {
  amountAt, currentMonthKey, euro, intervalLabel, monthLabel, monthlyEquivalent, parseEuro, plain,
} from "./format.js";

const TYPES = [
  { value: "expense", label: "Ausgaben" },
  { value: "income", label: "Einnahmen" },
  { value: "transfer", label: "Umbuchungen" },
];

export const ItemList = {
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const type = ref("expense");
    const query = ref("");
    const showInactive = ref(false);
    const quick = reactive({ id: null, amount: "", from: currentMonthKey(), mode: "from", error: "" });
    const nowKey = currentMonthKey();

    const filterLabel = computed(() =>
      s.itemFilter === "due_unknown" ? "ohne Fälligkeitsmonat" : s.itemFilter === "no_amount" ? "ohne Betrag" : ""
    );

    const groups = computed(() => {
      const d = s.data;
      if (!d) return [];
      const q = query.value.trim().toLowerCase();
      const items = d.items.filter((it) => {
        if (it.type !== type.value) return false;
        if (!showInactive.value && !it.active) return false;
        if (q && !it.name.toLowerCase().includes(q) && !(it.note || "").toLowerCase().includes(q)) return false;
        if (s.itemFilter === "due_unknown" && !(it.interval > 1 && !it.start_month)) return false;
        if (s.itemFilter === "no_amount" && amountAt(it, nowKey) !== 0) return false;
        return true;
      });
      if (type.value !== "expense") {
        return items.length ? [{ id: "all", name: TYPES.find((t) => t.value === type.value).label, color: null, items, monthly: items.reduce((x, it) => x + monthlyEquivalent(it, nowKey), 0) }] : [];
      }
      const cats = [...d.categories, { id: null, name: "Ohne Bereich", color: null }];
      return cats
        .map((c) => {
          const list = items.filter((it) => (it.category_id ?? null) === c.id);
          return { ...c, items: list, monthly: list.reduce((x, it) => x + monthlyEquivalent(it, nowKey), 0) };
        })
        .filter((g) => g.items.length || (g.id !== null && !q && !s.itemFilter));
    });

    const startQuick = (it) => {
      quick.id = it.id;
      quick.amount = plain(amountAt(it, nowKey));
      quick.from = nowKey;
      quick.mode = "from";
      quick.error = "";
    };
    const saveQuick = async (it) => {
      const cents = parseEuro(quick.amount);
      if (cents === null) {
        quick.error = "Betrag ungültig";
        return;
      }
      if (!quick.from) {
        quick.error = "Monat fehlt";
        return;
      }
      const res = await s.write(
        "set_amount",
        { item_id: it.id, valid_from: quick.from, amount: cents, mode: quick.mode },
        quick.mode === "from" ? `${it.name}: ${euro(cents)} ab ${monthLabel(quick.from)}` : `${it.name}: Betrag korrigiert`
      );
      if (res !== undefined) quick.id = null;
    };
    const historyHint = (it) => {
      const future = (it.amounts || []).filter(([from]) => from > nowKey);
      if (!future.length) return "";
      const [from, amount] = future[0];
      return `ab ${monthLabel(from)}: ${euro(amount)}`;
    };

    const newItem = (categoryId) => {
      s.editor = {
        item: {
          id: null, name: "", type: type.value, kind: "fixed", category_id: categoryId ?? null,
          person_id: null, account_id: null, target_account_id: null, interval: 1, start_month: null,
          months: [], begin: null, end: null, note: "", active: true, amounts: [], overrides: {},
        },
      };
    };

    return {
      s, TYPES, type, query, showInactive, groups, quick, startQuick, saveQuick, newItem, historyHint,
      filterLabel, amountAt, nowKey, euro, intervalLabel, monthlyEquivalent,
    };
  },
  template: `
  <div class="haf-items">
    <div class="haf-toolbar">
      <div class="seg">
        <button v-for="t in TYPES" :key="t.value" :class="{ on: type === t.value }" @click="type = t.value">{{ t.label }}</button>
      </div>
      <input class="search" type="search" v-model="query" placeholder="Suchen …" />
      <label class="check"><input type="checkbox" v-model="showInactive" /> archivierte</label>
      <button class="btn primary" @click="newItem(null)"><ha-icon icon="mdi:plus"></ha-icon>Posten</button>
    </div>
    <div v-if="filterLabel" class="haf-filter">Filter: {{ filterLabel }} <button class="btn text" @click="s.itemFilter = null">aufheben</button></div>

    <section v-for="g in groups" :key="String(g.id)" class="haf-card">
      <header>
        <h2><span v-if="type === 'expense'" class="dot" :style="{ background: g.color || 'var(--haf-neutral)' }"></span>{{ g.name }}</h2>
        <span class="muted">Ø {{ euro(g.monthly) }}/Monat</span>
      </header>
      <div v-for="it in g.items" :key="it.id" class="post" :class="{ inactive: !it.active }">
        <div class="post-main" @click="s.editor = { item: it }">
          <div class="post-name">{{ it.name }}
            <span v-if="it.kind === 'variable'" class="tag soft">variabel</span>
            <span v-if="!it.active" class="tag soft">archiviert</span>
          </div>
          <div class="post-meta">
            <span>{{ s.personName(it.person_id) }}</span> ·
            <span>{{ s.accountName(it.account_id) }}<template v-if="it.type === 'transfer'"> → {{ s.accountName(it.target_account_id) }}</template></span> ·
            <span :class="{ warn: it.interval > 1 && !it.start_month }">{{ intervalLabel(it) }}</span>
            <span v-if="historyHint(it)" class="next"> · {{ historyHint(it) }}</span>
          </div>
          <div v-if="it.note" class="post-note">{{ it.note }}</div>
        </div>
        <div class="post-amount">
          <template v-if="quick.id !== it.id">
            <button class="amount-btn" @click="startQuick(it)" title="Betrag ändern">
              <span class="num strong" :class="{ warn: amountAt(it, nowKey) === 0 }">{{ euro(amountAt(it, nowKey)) }}</span>
              <ha-icon icon="mdi:pencil-outline"></ha-icon>
            </button>
            <div v-if="it.interval !== 1" class="num muted small">Ø {{ euro(monthlyEquivalent(it, nowKey)) }}/M</div>
          </template>
          <form v-else class="quick-amount" @submit.prevent="saveQuick(it)">
            <input class="amount" v-model="quick.amount" inputmode="decimal" autofocus />
            <div class="seg small">
              <button type="button" :class="{ on: quick.mode === 'from' }" @click="quick.mode = 'from'">gilt ab</button>
              <button type="button" :class="{ on: quick.mode === 'correct' }" @click="quick.mode = 'correct'">Korrektur</button>
            </div>
            <input v-if="quick.mode === 'from'" type="month" v-model="quick.from" />
            <div class="hint-text" v-else>ersetzt den aktuellen Betrag ohne Historie</div>
            <div v-if="quick.error" class="error">{{ quick.error }}</div>
            <div class="row">
              <button type="button" class="btn text" @click="quick.id = null">Abbrechen</button>
              <button type="submit" class="btn primary">Speichern</button>
            </div>
          </form>
        </div>
      </div>
      <button v-if="type === 'expense' && g.id !== null" class="btn text add" @click="newItem(g.id)"><ha-icon icon="mdi:plus"></ha-icon>Posten in {{ g.name }}</button>
    </section>
    <p v-if="!groups.length" class="muted">Keine Posten gefunden.</p>
  </div>`,
};
