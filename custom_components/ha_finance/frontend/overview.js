// Übersicht: Kennzahlen, Monatsverlauf, Bereiche, Konten.
import { computed, ref } from "./vendor/vue.esm-browser.prod.js";
import { MonthChart } from "./chart.js";
import { ForecastCard } from "./forecast.js";
import { MONTHS_LONG, euro, euro0, percent } from "./format.js";

export const Overview = {
  components: { MonthChart, ForecastCard },
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const expanded = ref(null);
    const a = computed(() => s.analysis);
    const t = computed(() => a.value?.totals);

    const focus = computed(() =>
      s.focusCategory != null ? a.value?.categories.find((c) => c.id === s.focusCategory) : null
    );
    const chartValues = computed(() => (focus.value ? focus.value.months : t.value?.months || []));
    const chartColor = computed(() => focus.value?.color || "var(--haf-accent)");

    const categories = computed(() =>
      (a.value?.categories || []).filter((c) => c.total || c.prev_total).slice().sort((x, y) => y.total - x.total)
    );
    const maxCat = computed(() => Math.max(1, ...categories.value.map((c) => c.total)));

    const breakdown = (i) => {
      if (focus.value) {
        return focus.value.items
          .filter((it) => it.months[i])
          .slice()
          .sort((x, y) => y.months[i] - x.months[i])
          .slice(0, 6)
          .map((it) => ({ name: it.name, value: it.months[i], color: focus.value.color }));
      }
      const rows = (a.value?.categories || [])
        .filter((c) => c.months[i])
        .map((c) => ({ name: c.name, value: c.months[i], color: c.color }))
        .sort((x, y) => y.value - x.value);
      if (rows.length > 6) {
        const rest = rows.slice(5).reduce((sum, r) => sum + r.value, 0);
        return [...rows.slice(0, 5), { name: "Übrige", value: rest, color: null }];
      }
      return rows;
    };

    const delta = (c) => {
      if (!c.prev_total) return null;
      const d = (c.total - c.prev_total) / c.prev_total;
      if (Math.abs(d) < 0.0005) return { text: "±0 %", cls: "flat" };
      return { text: `${d > 0 ? "+" : "−"}${percent(Math.abs(d))}`, cls: d > 0 ? "up" : "down" };
    };

    const totalDelta = computed(() => {
      if (!t.value?.prev_expenses_year) return null;
      return delta({ total: t.value.expenses_year, prev_total: t.value.prev_expenses_year });
    });

    const soFarLabel = computed(() => {
      const e = a.value?.elapsed_months ?? 0;
      if (e === 0) return "noch nicht begonnen";
      if (e === 12) return "ganzes Jahr";
      return `Jan – ${MONTHS_LONG[e - 1]}`;
    });

    const toggle = (c) => {
      expanded.value = expanded.value === c.id ? null : c.id;
      s.focusCategory = expanded.value;
    };
    const openItem = (row) => {
      const item = s.data?.items.find((i) => i.id === row.id);
      if (item) s.editor = { item };
    };
    const showHint = (kind) => {
      s.itemFilter = kind;
      s.view = "items";
    };

    return {
      s, a, t, focus, chartValues, chartColor, categories, maxCat, breakdown, delta, totalDelta,
      soFarLabel, expanded, toggle, openItem, showHint, euro, euro0, percent,
    };
  },
  template: `
  <div v-if="a" class="haf-overview">
    <div class="haf-kpis">
      <div class="kpi main">
        <div class="kpi-label">Ausgaben {{ a.year }}<span v-if="a.elapsed_months < 12 && a.elapsed_months > 0"> (erwartet)</span></div>
        <div class="kpi-value">{{ euro0(t.expenses_year) }}</div>
        <div class="kpi-sub" v-if="totalDelta">
          <span :class="'delta ' + totalDelta.cls">{{ totalDelta.text }}</span> zum Vorjahr ({{ euro0(t.prev_expenses_year) }})
        </div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Bisher</div>
        <div class="kpi-value">{{ euro0(t.expenses_so_far) }}</div>
        <div class="kpi-sub">{{ soFarLabel }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Ø pro Monat</div>
        <div class="kpi-value">{{ euro0(t.avg_month) }}</div>
        <div class="kpi-sub">Fixkosten {{ percent(t.expenses_year ? t.fixed_year / t.expenses_year : 0) }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Einnahmen − Ausgaben</div>
        <div class="kpi-value" :class="{ negative: t.balance_year < 0 }">{{ t.balance_year < 0 ? '−' : '' }}{{ euro0(Math.abs(t.balance_year)) }}</div>
        <div class="kpi-sub">Einnahmen {{ euro0(t.income_year) }}</div>
      </div>
    </div>

    <div v-if="a.hints.due_unknown.length || a.hints.no_amount.length" class="haf-hints">
      <button v-if="a.hints.due_unknown.length" class="hint" @click="showHint('due_unknown')">
        <ha-icon icon="mdi:calendar-question"></ha-icon>
        {{ a.hints.due_unknown.length }} Posten ohne Fälligkeitsmonat – werden gleichmäßig verteilt
      </button>
      <button v-if="a.hints.no_amount.length" class="hint" @click="showHint('no_amount')">
        <ha-icon icon="mdi:help-circle-outline"></ha-icon>
        {{ a.hints.no_amount.length }} Posten ohne Betrag
      </button>
    </div>

    <section class="haf-card">
      <header>
        <h2>Monatsverlauf<span v-if="focus" class="chip" @click="toggle(focus)">
          <span class="dot" :style="{ background: focus.color }"></span>{{ focus.name }} ✕</span></h2>
        <span class="muted">{{ s.mode === 'spread' ? 'auf Monate umgelegt' : 'nach Fälligkeit' }}</span>
      </header>
      <MonthChart :values="chartValues" :elapsed="a.elapsed_months" :year="a.year" :color="chartColor"
                  :breakdown="breakdown" />
    </section>

    <section class="haf-card">
      <header><h2>Bereiche</h2><span class="muted">Jahr · Ø Monat · Anteil · Vorjahr</span></header>
      <div class="haf-cats">
        <template v-for="c in categories" :key="c.id">
          <button class="cat-row" :class="{ open: expanded === c.id }" @click="toggle(c)">
            <span class="cat-name"><span class="dot" :style="{ background: c.color || 'var(--haf-neutral)' }"></span>{{ c.name }}</span>
            <span class="cat-bar"><span :style="{ width: (100 * c.total / maxCat) + '%', background: c.color || 'var(--haf-neutral)' }"></span></span>
            <span class="num strong">{{ euro0(c.total) }}</span>
            <span class="num avg">{{ euro0(c.total / 12) }}</span>
            <span class="num muted">{{ percent(c.share) }}</span>
            <span class="num delta" :class="delta(c)?.cls">{{ delta(c)?.text || '–' }}</span>
          </button>
          <div v-if="expanded === c.id" class="cat-items">
            <div v-for="it in c.items" :key="it.id" class="item-row" @click="openItem(it)">
              <span class="item-name">{{ it.name }}
                <span class="tag">{{ s.personName(it.person_id) }}</span>
                <span v-if="it.kind === 'variable'" class="tag soft">variabel</span>
                <span v-if="it.due_unknown" class="tag soft">Fälligkeit offen</span>
              </span>
              <span class="num">{{ euro(it.total) }}</span>
              <span class="num muted">{{ euro(it.total / 12) }}/M</span>
            </div>
            <div v-if="c.singles.count" class="item-row single">
              <span class="item-name">Einzelausgaben <span class="tag soft">{{ c.singles.count }}×</span></span>
              <span class="num">{{ euro(c.singles.total) }}</span>
              <span class="num muted">{{ euro(c.singles.total / 12) }}/M</span>
            </div>
          </div>
        </template>
      </div>
    </section>

    <ForecastCard :store="s" />

    <section class="haf-card" v-if="a.accounts.length">
      <header><h2>Konten</h2><span class="muted">Ø pro Monat im Jahr {{ a.year }}</span></header>
      <div class="haf-scroll">
        <table class="haf-table accounts">
          <thead><tr><th>Konto</th><th>Einnahmen</th><th>Umbuchungen</th><th>Ausgaben</th><th>Saldo</th></tr></thead>
          <tbody>
            <tr v-for="acc in a.accounts" :key="String(acc.id)">
              <td>{{ acc.name }}</td>
              <td class="num">{{ euro(acc.income) }}</td>
              <td class="num">{{ acc.transfers_in - acc.transfers_out >= 0 ? '+' : '−' }}{{ euro(Math.abs(acc.transfers_in - acc.transfers_out)) }}</td>
              <td class="num">{{ euro(acc.expenses) }}</td>
              <td class="num strong" :class="{ negative: acc.balance < -0.5 }">
                <ha-icon v-if="acc.balance < -0.5" icon="mdi:alert-circle-outline"></ha-icon>
                {{ acc.balance < 0 ? '−' : '' }}{{ euro(Math.abs(acc.balance)) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>`,
};
