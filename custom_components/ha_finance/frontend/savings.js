// Sparquote: Anteil der Einnahmen, der übrig bleibt, je Monat (Balken über/unter null) und fürs Jahr mit Ampel.
import { computed, onBeforeUnmount, onMounted, ref } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS, MONTHS_LONG, euro0, percent } from "./format.js";

const H = 150;
const PAD = { top: 18, bottom: 22, left: 40, right: 6 };
const GOOD = 0.1; // ab 10 % grün

export const SavingsCard = {
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const a = computed(() => s.analysis);
    const t = computed(() => a.value?.totals);
    const box = ref(null);
    const width = ref(640);
    let observer = null;
    onMounted(() => {
      observer = new ResizeObserver((e) => {
        const w = Math.round(e[0].contentRect.width);
        if (w > 0) width.value = w;
      });
      if (box.value) observer.observe(box.value);
    });
    onBeforeUnmount(() => observer && observer.disconnect());

    const rate = (inc, exp) => (inc > 0 ? (inc - exp) / inc : null);
    // mit Kontofilter: Umbuchungen von anderen Konten zählen als Zufluss, an andere Konten als Abfluss
    const tin = (i) => (t.value.transfers_in_months || [])[i] || 0;
    const tout = (i) => (t.value.transfers_out_months || [])[i] || 0;
    const months = computed(() => (t.value?.months || []).map((e, i) => {
      const inc = (t.value.income_months[i] || 0) + tin(i);
      const exp = e + tout(i);
      return { i, inc, exp, rest: inc - exp, rate: rate(inc, exp), future: i >= a.value.elapsed_months };
    }));
    const year = computed(() => {
      if (!t.value) return null;
      const inc = months.value.reduce((x, r) => x + r.inc, 0);
      const exp = months.value.reduce((x, r) => x + r.exp, 0);
      return rate(inc, exp);
    });
    // bisher: nur begonnene Monate
    const soFar = computed(() => {
      const done = months.value.filter((x) => !x.future);
      if (!done.length) return null;
      const inc = done.reduce((x, r) => x + r.inc, 0);
      const exp = done.reduce((x, r) => x + r.exp, 0);
      return { rate: rate(inc, exp), rest: inc - exp, n: done.length };
    });
    const level = (r) => (r == null ? "" : r >= GOOD ? "good" : r >= 0 ? "warn" : "bad");
    const verdict = (r) => (r == null ? "keine Einnahmen erfasst" : r >= 0.2 ? "sehr gut" : r >= GOOD ? "gut" : r >= 0 ? "knapp" : "mehr ausgegeben als eingenommen");

    const chart = computed(() => {
      const W = width.value;
      const vals = months.value.map((x) => x.rate).filter((x) => x != null);
      const hi = Math.max(0.3, ...vals.map((v) => Math.min(1, v)));
      const lo = Math.min(0, ...vals.map((v) => Math.max(-1, v)));
      const plotH = H - PAD.top - PAD.bottom;
      const y = (v) => PAD.top + ((hi - Math.max(lo, Math.min(hi, v))) / (hi - lo)) * plotH;
      const step = (W - PAD.left - PAD.right) / 12;
      const bw = Math.max(6, Math.min(34, step * 0.6));
      const bars = months.value.map((x) => {
        const cx = PAD.left + x.i * step + step / 2;
        if (x.rate == null) return { ...x, cx, none: true };
        const y0 = y(0);
        const y1 = y(x.rate);
        return { ...x, cx, x: cx - bw / 2, y: Math.min(y0, y1), h: Math.max(1.5, Math.abs(y1 - y0)), lvl: level(x.rate), ly: x.rate >= 0 ? y1 - 5 : y1 + 12 };
      });
      const ticks = [lo, 0, hi / 2, hi].filter((v, i, arr) => arr.indexOf(v) === i);
      return { W, bars, ticks, y, zero: y(0), avg: year.value != null ? y(year.value) : null, step };
    });
    const pickMonth = (i) => {
      s.month = s.month === i + 1 ? null : i + 1;
    };
    return { a, t, box, months, year, soFar, level, verdict, chart, H, PAD, MONTHS, MONTHS_LONG, euro0, percent, pickMonth, s };
  },
  template: `
  <section v-if="a && t && months.some((x) => x.inc > 0)" class="haf-card savings-card">
    <header><h2>Sparquote <span class="muted count">{{ a.year }}</span></h2>
      <span class="muted small">Anteil der Einnahmen, der übrig bleibt</span></header>
    <div class="sv-kpis">
      <div>
        <div class="kpi-label">{{ a.elapsed_months < 12 && a.elapsed_months > 0 && a.basis !== 'actual' ? 'Jahr (erwartet)' : 'Jahr' }}</div>
        <div class="kpi-value" :class="'sv-' + level(year)">{{ year == null ? '–' : percent(year) }}</div>
        <div class="kpi-sub">{{ verdict(year) }} · {{ euro0(Math.abs(t.balance_year)) }} {{ t.balance_year < 0 ? 'Fehlbetrag' : 'übrig' }}</div>
      </div>
      <div v-if="soFar && soFar.n < 12">
        <div class="kpi-label">Bisher ({{ soFar.n }} Monate)</div>
        <div class="kpi-value" :class="'sv-' + level(soFar.rate)">{{ soFar.rate == null ? '–' : percent(soFar.rate) }}</div>
        <div class="kpi-sub">{{ euro0(Math.abs(soFar.rest)) }} {{ soFar.rest < 0 ? 'Fehlbetrag' : 'übrig' }}</div>
      </div>
      <div>
        <div class="kpi-label">Ø übrig pro Monat</div>
        <div class="kpi-value" :class="{ negative: t.balance_year < 0 }">{{ euro0(Math.abs(t.balance_year / 12)) }}</div>
        <div class="kpi-sub">Ampel: grün ab 10 %</div>
      </div>
    </div>
    <div class="haf-chart sv-chart" ref="box">
      <svg :viewBox="'0 0 ' + chart.W + ' ' + H" :width="chart.W" :height="H" role="img" aria-label="Sparquote je Monat">
        <g class="grid">
          <g v-for="v in chart.ticks" :key="v">
            <line :x1="PAD.left" :x2="chart.W - PAD.right" :y1="chart.y(v)" :y2="chart.y(v)" :class="v === 0 ? 'base' : ''" />
            <text :x="PAD.left - 6" :y="chart.y(v) + 4" text-anchor="end">{{ Math.round(v * 100) }} %</text>
          </g>
        </g>
        <line v-if="chart.avg != null" class="sv-avg" :x1="PAD.left" :x2="chart.W - PAD.right" :y1="chart.avg" :y2="chart.avg" />
        <g v-for="b in chart.bars" :key="b.i" @click="pickMonth(b.i)" class="sv-bar" :class="{ sel: s.month === b.i + 1 }">
          <rect v-if="!b.none" :x="b.x" :y="b.y" :width="Math.max(6, Math.min(34, chart.step * 0.6))" :height="b.h" rx="3"
                :class="['sv-' + b.lvl, { future: b.future }]"><title>{{ MONTHS_LONG[b.i] }}: {{ percent(b.rate) }} ({{ euro0(b.rest) }})</title></rect>
          <text v-if="!b.none && chart.step > 34" :x="b.cx" :y="b.ly" text-anchor="middle" class="sv-val">{{ Math.round(b.rate * 100) }}</text>
          <text :x="b.cx" :y="H - 6" text-anchor="middle" :class="{ current: s.month === b.i + 1 }">{{ MONTHS[b.i] }}</text>
          <rect :x="b.cx - chart.step / 2" :y="0" :width="chart.step" :height="H" fill="transparent" />
        </g>
      </svg>
    </div>
    <p class="muted small">Gestrichelt: Jahresschnitt. Blass: erwartete Monate. Antippen wählt den Monat.</p>
  </section>`,
};
