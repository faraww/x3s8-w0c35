// Prognose: nächste Monate und je variablem Posten (Schätzung -> tatsächlicher Durchschnitt).
import { computed, ref } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS_LONG, displayName, euro, euro0, percent } from "./format.js";

const ROWS = 8;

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
    const showAll = ref(false);
    const f = computed(() => s.forecast);
    const rows = computed(() => {
      const list = f.value?.items || [];
      return showAll.value ? list : list.slice(0, ROWS);
    });
    const deviation = (r) => (r.estimate ? (r.forecast - r.estimate) / r.estimate : 0);
    const canAdopt = (r) => r.months > 0 && r.suggested_amount != null && Math.abs(deviation(r)) >= 0.02;
    const adopt = (r) => {
      const from = nextMonthKey();
      s.write(
        "set_amount",
        { item_id: r.id, valid_from: from, amount: r.suggested_amount, mode: "from" },
        `${displayName(r.name)}: Schätzung ab ${monthName(from)} auf ${euro(r.forecast)}/Monat gesetzt`
      );
    };
    const category = (id) => s.category(id);
    const trendLabel = { up: "steigend", down: "fallend", flat: "gleichbleibend" };
    return { s, f, rows, showAll, deviation, canAdopt, adopt, category, monthName, euro, euro0, percent, trendLabel, ROWS, displayName };
  },
  template: `
  <section v-if="f" class="haf-card forecast">
    <header>
      <h2>Prognose</h2>
      <span class="muted">{{ s.mode === 'spread' ? 'auf Monate umgelegt' : 'nach Fälligkeit' }}</span>
    </header>
    <div class="fc-months">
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
    <div class="haf-scroll">
      <table class="haf-table fc-table">
        <thead>
          <tr><th>Variabler Posten</th><th>Schätzung</th><th>Ø erfasst</th><th>Prognose <span class="muted small">(ggü. Schätzung)</span></th><th>Spanne</th><th title="letzte 3 gegen die 3 Monate davor">Trend</th><th></th></tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.id">
            <td><span class="dot" :style="{ background: category(r.category_id)?.color || 'var(--haf-neutral)' }"></span>{{ displayName(r.name) }}
              <span v-if="r.person_id != null" class="tag">{{ s.personName(r.person_id) }}</span></td>
            <td class="num muted">{{ euro0(r.estimate) }}</td>
            <td class="num">{{ r.actual_avg != null ? euro0(r.actual_avg) : '–' }}<span v-if="r.months" class="muted small"> ({{ r.months }} M.)</span></td>
            <td class="num strong">{{ euro0(r.forecast) }}
              <span v-if="r.months && Math.abs(deviation(r)) >= 0.02" class="delta" :class="deviation(r) > 0 ? 'up' : 'down'">{{ deviation(r) > 0 ? '+' : '−' }}{{ percent(Math.abs(deviation(r))) }}</span></td>
            <td class="num muted">{{ r.low != null ? euro0(r.low) + ' – ' + euro0(r.high) : '–' }}</td>
            <td><span v-if="r.trend" class="trend" :class="r.trend" :title="trendLabel[r.trend]">{{ r.trend === 'up' ? '↗' : r.trend === 'down' ? '↘' : '→' }} {{ trendLabel[r.trend] }}</span><span v-else class="muted">–</span></td>
            <td><button v-if="canAdopt(r)" class="btn text small-btn" @click="adopt(r)" title="Schätzung ab nächstem Monat auf die Prognose setzen">übernehmen</button></td>
          </tr>
        </tbody>
      </table>
    </div>
    <button v-if="f.items.length > ROWS" class="btn text" @click="showAll = !showAll">{{ showAll ? 'weniger' : 'alle ' + f.items.length + ' anzeigen' }}</button>
    <p class="muted small">Prognose = gewichteter Mittelwert aus den letzten bis zu 6 erfassten Monaten und eurer Schätzung (zählt wie 2 Monate).
      Spanne ab 3 erfassten Monaten. Monate ohne Erfassung zählen nicht als 0 €.</p>
  </section>`,
};
