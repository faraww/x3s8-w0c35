// Posten-Liste mit schneller Betragsanpassung.
import { computed, ref, reactive } from "./vendor/vue.esm-browser.prod.js";
import {
  MONTHS, remember, amountAt, currentMonthKey, euro, intervalLabel, monthLabel, monthlyEquivalent, parseEuro, plain,
} from "./format.js";
import { ItemTx } from "./itemtx.js";
import { RecurringCard } from "./recurring.js";

const TYPES = [
  { value: "expense", label: "Ausgaben" },
  { value: "income", label: "Einnahmen" },
  { value: "transfer", label: "Umbuchungen" },
];

export const ItemList = {
  components: { ItemTx, RecurringCard },
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const type = ref("expense");
    const query = ref("");
    const showInactive = ref(false);
    const quick = reactive({ id: null, amount: "", from: currentMonthKey(), mode: "from", error: "" });
    const nowKey = currentMonthKey();

    const filterLabel = computed(() =>
      s.itemFilter === "due_unknown" ? "ohne Fälligkeitsmonat" : s.itemFilter === "no_amount" ? "ohne Betrag"
        : s.itemFilter === "never_booked" ? "nie gebucht (Plan ohne passende Buchung)" : ""
    );

    // Trennung nach Person: Gruppierung (Bereich oder Person) und Filter auf eine Person, je Gerät gemerkt
    const groupBy = remember("haf-items-group", "category"); // category | person
    const personFilter = ref(null); // null = alle, "family" = Familie, sonst Personen-Id
    const personKey = (it) => (it.person_id == null ? "family" : it.person_id);
    const baseItems = computed(() => {
      const d = s.data;
      if (!d) return [];
      const q = query.value.trim().toLowerCase();
      return d.items.filter((it) => {
        if (it.type !== type.value) return false;
        if (!showInactive.value && !it.active) return false;
        if (q && !it.name.toLowerCase().includes(q) && !(it.note || "").toLowerCase().includes(q)) return false;
        if (s.itemFilter === "due_unknown" && !dueMissing(it)) return false;
        if (s.itemFilter === "no_amount" && amountAt(it, nowKey) !== 0) return false;
        if (s.itemFilter === "never_booked" && !((s.analysis && s.analysis.hints.never_booked) || []).includes(it.id)) return false;
        return true;
      });
    });
    // Personen mit Summe je Monat (aktive Posten), für die Auswahl oben
    const personChips = computed(() => {
      const list = [{ key: "family", name: "Familie" }, ...(s.data?.persons || []).map((p) => ({ key: p.id, name: p.name }))];
      return list.map((p) => {
        const items = baseItems.value.filter((it) => personKey(it) === p.key);
        return { ...p, color: s.personColor(p.key), count: items.length,
          monthly: items.filter((it) => it.active).reduce((x, it) => x + monthlyEquivalent(it, nowKey), 0) };
      }).filter((p) => p.count || p.key === personFilter.value);
    });
    const chipsTotal = computed(() => personChips.value.reduce((x, p) => x + p.monthly, 0));
    const pickPerson = (key) => {
      personFilter.value = personFilter.value === key ? null : key;
    };

    const groups = computed(() => {
      const d = s.data;
      if (!d) return [];
      const q = query.value.trim().toLowerCase();
      const items = baseItems.value.filter((it) => personFilter.value == null || personKey(it) === personFilter.value);
      const sum = (list) => list.filter((it) => it.active).reduce((x, it) => x + monthlyEquivalent(it, nowKey), 0);
      if (groupBy.value === "person") {
        const order = (it) => {
          const c = s.category(it.category_id);
          return `${String(c ? c.sort ?? 0 : 999).padStart(4, "0")}|${c?.name || ""}|${it.name}`;
        };
        return [{ key: "family", name: "Familie" }, ...d.persons.map((p) => ({ key: p.id, name: p.name }))]
          .map((p) => {
            const list = items.filter((it) => personKey(it) === p.key).sort((x, y) => order(x).localeCompare(order(y)));
            return { id: "p" + p.key, name: p.name, color: s.personColor(p.key), person: true, items: list, monthly: sum(list) };
          })
          .filter((g) => g.items.length);
      }
      if (type.value !== "expense") {
        return items.length ? [{ id: "all", name: TYPES.find((t) => t.value === type.value).label, color: null, items, monthly: items.reduce((x, it) => x + monthlyEquivalent(it, nowKey), 0) }] : [];
      }
      const cats = [...d.categories, { id: null, name: "Ohne Bereich", color: null }];
      return cats
        .map((c) => {
          const list = items.filter((it) => (it.category_id ?? null) === c.id);
          return { ...c, items: list, monthly: list.reduce((x, it) => x + monthlyEquivalent(it, nowKey), 0) };
        })
        .filter((g) => g.items.length || (g.id !== null && !q && !s.itemFilter && personFilter.value == null));
    });

    // eingeklappte Bereiche (je Gerät gemerkt); bei Suche oder Filter ist alles offen
    const closed = remember("haf-items-closed", []);
    const isOpen = (g) => !!query.value.trim() || !!s.itemFilter || personFilter.value != null || !closed.value.includes(String(g.id));
    const toggleGroup = (g) => {
      const key = String(g.id);
      closed.value = closed.value.includes(key) ? closed.value.filter((k) => k !== key) : [...closed.value, key];
    };
    const allClosed = computed(() => groups.value.length > 0 && groups.value.every((g) => closed.value.includes(String(g.id))));
    const toggleAll = () => {
      closed.value = allClosed.value ? [] : groups.value.map((g) => String(g.id));
    };
    // Fälligkeit direkt in der Zeile setzen: bei jährlich 12 Monate, sonst der erste Monat des Rhythmus
    const dueOpen = (it) => dueMissing(it) && it.active;
    const dueChoices = (it) =>
      Array.from({ length: it.interval }, (_x, i) => ({
        month: i + 1,
        label: it.interval === 12 ? MONTHS[i]
          : Array.from({ length: 12 / it.interval }, (_y, k) => MONTHS[i + k * it.interval]).join("/"),
      }));
    const setDue = (it, month) =>
      s.write("save_item", { ...it, start_month: month }, `${it.name}: fällig ${dueChoices(it)[month - 1].label}`);

    const txOpen = ref(null);
    // Fälligkeitsmonat nur bei festen Posten nötig; variable Posten verteilen sich ohnehin
    const dueMissing = (it) => it.kind === "fixed" && it.interval > 1 && !it.start_month;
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
      groupBy, personFilter, personChips, chipsTotal, pickPerson,
      isOpen, toggleGroup, toggleAll, allClosed, dueOpen, dueMissing, dueChoices, setDue, txOpen,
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
      <div class="seg small" title="Gruppieren nach">
        <button :class="{ on: groupBy === 'category' }" @click="groupBy = 'category'">nach Bereich</button>
        <button :class="{ on: groupBy === 'person' }" @click="groupBy = 'person'">nach Person</button>
      </div>
      <button v-if="type === 'expense' || groupBy === 'person'" class="btn text" @click="toggleAll">{{ allClosed ? 'Alle aufklappen' : 'Alle zuklappen' }}</button>
      <button class="btn primary" @click="newItem(null)"><ha-icon icon="mdi:plus"></ha-icon>Posten</button>
    </div>
    <div v-if="personChips.length > 1 || personFilter != null" class="person-chips">
      <button v-for="p in personChips" :key="String(p.key)" class="person-chip" :class="{ on: personFilter === p.key, off: personFilter != null && personFilter !== p.key }" @click="pickPerson(p.key)">
        <span class="pc-top"><span class="dot" :style="{ background: p.color }"></span>{{ p.name }}<span class="muted count">{{ p.count }}</span></span>
        <span class="pc-val">{{ euro(p.monthly) }}<span class="muted">/M</span></span>
        <span class="pc-bar"><span :style="{ width: (chipsTotal ? 100 * p.monthly / chipsTotal : 0) + '%', background: p.color }"></span></span>
      </button>
    </div>
    <div v-if="filterLabel" class="haf-filter">Filter: {{ filterLabel }} <button class="btn text" @click="s.itemFilter = null">aufheben</button></div>

    <RecurringCard v-if="type !== 'transfer' && !query && !s.itemFilter" :store="s" :type="type"></RecurringCard>

    <section v-for="g in groups" :key="String(g.id)" class="haf-card">
      <header class="fold" :class="{ shut: !isOpen(g) }" @click="toggleGroup(g)">
        <h2><ha-icon :icon="isOpen(g) ? 'mdi:chevron-down' : 'mdi:chevron-right'"></ha-icon><span v-if="type === 'expense' || g.person" class="dot" :style="{ background: g.color || 'var(--haf-neutral)' }"></span>{{ g.name }}
          <span class="muted count">{{ g.items.length }}</span></h2>
        <span class="muted">Ø {{ euro(g.monthly) }}/Monat</span>
      </header>
      <template v-if="isOpen(g)">
      <div v-for="it in g.items" :key="it.id" class="post" :class="{ inactive: !it.active }">
        <div class="post-main" @click="s.editor = { item: it }">
          <div class="post-name">{{ it.name }}
            <span v-if="g.person && it.type === 'expense'" class="tag cat-tag"><span class="dot" :style="{ background: s.category(it.category_id)?.color || 'var(--haf-neutral)' }"></span>{{ s.category(it.category_id)?.name || 'Ohne Bereich' }}</span>
            <span v-if="it.kind === 'variable'" class="tag soft">{{ it.irregular ? 'unregelmäßig' : 'variabel' }}</span>
            <span v-if="it.kind === 'cash'" class="tag soft">Abhebungen</span>
            <span v-if="s.isCashAccount(it.account_id)" class="tag cash">bar</span>
            <span v-if="!it.active" class="tag soft">archiviert</span>
            <span v-if="it.tax === 1" class="tag tax" title="steuerlich relevant">Steuer</span>
          </div>
          <div class="post-meta">
            <span class="post-person"><span class="dot" :style="{ background: s.personColor(it.person_id) }"></span>{{ s.personName(it.person_id) }}</span> ·
            <span>{{ s.accountName(it.account_id) }}<template v-if="it.type === 'transfer'"> → {{ s.accountName(it.target_account_id) }}</template></span> ·
            <span :class="{ warn: dueMissing(it) }">{{ intervalLabel(it) }}</span>
            <span v-if="historyHint(it)" class="next"> · {{ historyHint(it) }}</span>
          </div>
          <div v-if="it.note" class="post-note">{{ it.note }}</div>
          <button v-if="it.type !== 'transfer'" class="btn text small-btn tx-toggle" @click.stop="txOpen = txOpen === it.id ? null : it.id">
            <ha-icon :icon="txOpen === it.id ? 'mdi:chevron-up' : 'mdi:format-list-bulleted'"></ha-icon>{{ txOpen === it.id ? 'Buchungen ausblenden' : 'Buchungen ansehen' }}</button>
          <div v-if="dueOpen(it)" class="due-chips" @click.stop>
            <span class="muted small">Fällig im:</span>
            <button v-for="c in dueChoices(it)" :key="c.month" @click="setDue(it, c.month)">{{ c.label }}</button>
          </div>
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
        <ItemTx v-if="txOpen === it.id" :store="s" :item="it" />
      </div>
      <button v-if="type === 'expense' && g.id !== null && !g.person" class="btn text add" @click="newItem(g.id)"><ha-icon icon="mdi:plus"></ha-icon>Posten in {{ g.name }}</button>
      </template>
    </section>
    <p v-if="!groups.length" class="muted">Keine Posten gefunden.</p>
  </div>`,
};
