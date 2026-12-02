// Prognose: nächste Monate und je variablem Posten (Schätzung -> Prognose).
import { computed, ref } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS_LONG, displayName, euro, euro0, percent, remember } from "./format.js";

const ROWS = 6;
const ADOPT_MIN_MONTHS = 3;
const ADOPT_MIN_DEVIATION = 0.1;

function monthName(key) {
  const [y, m] = key.split("-").map(Number);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}

function nextMonthKey() {
  const d = new Date();
  const y = d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear();
  const m = (d.getMonth() + 1) % 12 + 1;
  return `${y}-${String(m).padStart(2, "0")}`;
}

export const ForecastCard = {
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const open = remember("haf-open-forecast", true);
    const showAll = ref(false);
    const detail = ref(null);
    const f = computed(() => s.forecast);
    const rows = computed(() => {
      const list = f.value?.items || [];
      return showAll.value ? list : list.slice(0, ROWS);
    });
    // drei gleiche Monate brauchen keine drei Kacheln
    const sameMonths = computed(() => {
      const m = f.value?.months || [];
      return m.every((x) => Math.abs(x.total - m[0].total) < 100);
    });
    const deviation = (r) => (r.estimate ? (r.forecast - r.estimate) / r.estimate : 0);
    const hasDev = (r) => r.months > 0 && Math.abs(deviation(r)) >= 0.02;
    const canAdopt = (r) =>
      r.months >= ADOPT_MIN_MONTHS && r.suggested_amount != null && Math.abs(deviation(r)) >= ADOPT_MIN_DEVIATION;
    const adopt = (r) => {
      const from = nextMonthKey();
      s.write(
        "set_amount",
        { item_id: r.id, valid_from: from, amount: r.suggested_amount, mode: "from" },
        `${displayName(r.name)}: Schätzung ab ${monthName(from)} auf ${euro(r.forecast)}/Monat gesetzt`
      );
    };
    const category = (id) => s.category(id);
    const trendLabel = { up: "↗ steigend", down: "↘ fallend", flat: "→ gleichbleibend" };
    return {
      s, f, rows, showAll, open, detail, sameMonths, deviation, hasDev, canAdopt, adopt, category,
      monthName, euro, euro0, percent, trendLabel, ROWS, displayName,
    };
  },
  template: `
  <section v-if="f" class="haf-card forecast">
    <header class="fold" @click="open = !open">
      <h2><ha-icon :icon="open ? 'mdi:chevron-down' : 'mdi:chevron-right'"></ha-icon>Prognose</h2>
      <span class="muted" v-if="f.months.length">{{ monthName(f.months[0].key) }}: <b>{{ euro0(f.months[0].total) }}</b></span>
    </header>
    <template v-if="open">
      <p v-if="sameMonths && f.months.length" class="fc-line">
        In den nächsten {{ f.months.length }} Monaten jeweils rund <b>{{ euro0(f.months[0].total) }}</b>
        <span class="muted">(fix {{ euro0(f.months[0].fixed) }} · variabel {{ euro0(f.months[0].variable) }}<template v-if="f.months[0].singles"> · einzeln {{ euro0(f.months[0].singles) }}</template>)</span>
      </p>
      <div v-else class="fc-months">
        <div v-for="m in f.months" :key="m.key" class="fc-month">
          <div class="kpi-label">{{ monthName(m.key) }}</div>
          <div class="fc-total">{{ euro0(m.total) }}</div>
          <div class="kpi-sub">fix {{ euro0(m.fixed) }} · variabel {{ euro0(m.variable) }}<template v-if="m.singles"> · einzeln {{ euro0(m.singles) }}</template></div>
        </div>
      </div>
      <p v-if="!f.with_data" class="muted small fc-note">
        Noch keine erfassten Ausgaben zu den variablen Posten. Die Prognose entspricht deshalb euren Schätzungen
        und wird mit jedem erfassten Monat genauer.
      </p>
      <div class="fc-head muted small"><span>Variabler Posten</span><span>Schätzung → Prognose</span></div>
      <template v-for="r in rows" :key="r.id">
        <div class="fc-row" :class="{ open: detail === r.id }" @click="detail = detail === r.id ? null : r.id">
          <span class="fc-name"><span class="dot" :style="{ background: category(r.category_id)?.color || 'var(--haf-neutral)' }"></span>
            <span>{{ displayName(r.name) }}<span v-if="r.person_id != null" class="tag">{{ s.personName(r.person_id) }}</span></span></span>
          <span class="num"><span class="muted">{{ euro0(r.estimate) }} → </span><b>{{ euro0(r.forecast) }}</b>
            <span v-if="hasDev(r)" class="delta" :class="deviation(r) > 0 ? 'up' : 'down'">{{ deviation(r) > 0 ? '+' : '−' }}{{ percent(Math.abs(deviation(r))) }}</span></span>
        </div>
        <div v-if="detail === r.id" class="fc-detail">
          <span>Ø erfasst: <b>{{ r.actual_avg != null ? euro0(r.actual_avg) : '–' }}</b><template v-if="r.months"> ({{ r.months }} Monate)</template></span>
          <span v-if="r.low != null">Spanne: {{ euro0(r.low) }} – {{ euro0(r.high) }}</span>
          <span v-if="r.trend">Trend: {{ trendLabel[r.trend] }}</span>
          <button v-if="canAdopt(r)" class="btn small-btn" @click.stop="adopt(r)">Prognose als neue Schätzung übernehmen</button>
        </div>
      </template>
      <button v-if="f.items.length > ROWS" class="btn text" @click="showAll = !showAll">{{ showAll ? 'weniger' : 'alle ' + f.items.length + ' anzeigen' }}</button>
      <p class="muted small">Prognose = Mittel aus den letzten bis zu 6 erfassten Monaten und eurer Schätzung (zählt wie 2 Monate). Antippen zeigt Details.</p>
    </template>
  </section>`,
};
