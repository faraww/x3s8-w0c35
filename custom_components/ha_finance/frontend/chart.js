// Monatsverlauf als gestapeltes SVG-Säulendiagramm (Farben der Bereiche) mit Tooltip.
import { computed, onBeforeUnmount, onMounted, ref } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS, MONTHS_LONG, euro, euro0 } from "./format.js";

const H = 260;
const PAD = { top: 26, right: 8, bottom: 26, left: 52 };
const R = 4;
const GAP = 2; // Fuge zwischen den Segmenten in Flächenfarbe

function niceMax(v) {
  if (v <= 0) return 100;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  for (const f of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (f * exp >= v) return f * exp;
  }
  return 10 * exp;
}

function segPath(x, y, w, h, round) {
  if (h <= 0) return "";
  const r = round ? Math.min(R, h, w / 2) : 0;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function shortEuro(cents) {
  const e = cents / 100;
  if (Math.abs(e) >= 10000) return `${Math.round(e / 1000)}k`;
  if (Math.abs(e) >= 1000) return `${(e / 1000).toFixed(1).replace(".", ",")}k`;
  return `${Math.round(e)}`;
}

export const MonthChart = {
  props: {
    // [{ id, name, color, values: [12 Werte in Cent] }], unterstes Segment zuerst
    stacks: { type: Array, required: true },
    elapsed: { type: Number, default: 12 }, // Monate bis einschließlich laufendem Monat
    year: { type: Number, required: true },
    income: { type: Array, default: null }, // 12 Werte, als Marke je Monat
    // { index: 0-12, key: 'JJJJ-MM', total, parts: {id: Wert} } – Index 12 = Januar des Folgejahres
    forecast: { type: Object, default: null },
    label: { type: String, default: "Ausgaben" },
    selected: { type: Number, default: null }, // 1-12: gewählter Monat
  },
  emits: ["pick"],
  setup(props, { emit }) {
    const hover = ref(null);
    const box = ref(null);
    const width = ref(640);
    let observer = null;
    onMounted(() => {
      // Breite messen, damit Schrift und Balken nicht mitskalieren
      observer = new ResizeObserver((entries) => {
        const w = Math.round(entries[0].contentRect.width);
        if (w > 0) width.value = w;
      });
      observer.observe(box.value);
    });
    onBeforeUnmount(() => observer && observer.disconnect());
    const plotH = H - PAD.top - PAD.bottom;
    const W = computed(() => width.value);
    const count = computed(() => (props.forecast && props.forecast.index === 12 ? 13 : 12));
    const step = computed(() => (width.value - PAD.left - PAD.right) / count.value);
    const barW = computed(() => Math.max(6, Math.min(44, step.value * 0.66)));

    // je Spalte: Segmente (Wert je Bereich), Summe, Art
    const columns = computed(() => {
      const cols = [];
      for (let i = 0; i < count.value; i++) {
        const isForecast = !!props.forecast && props.forecast.index === i;
        const parts = props.stacks
          .map((s) => ({
            id: s.id, name: s.name, color: s.color, faded: !!s.faded,
            value: Math.max(0, isForecast ? props.forecast.parts[s.id] || 0 : s.values[i] || 0),
          }))
          .filter((p) => p.value > 0);
        cols.push({
          i, parts, total: parts.reduce((x, p) => x + p.value, 0), forecast: isForecast,
          future: i >= props.elapsed, current: i === props.elapsed - 1 && props.elapsed < 12,
          income: props.income && i < 12 ? props.income[i] : null,
        });
      }
      return cols;
    });
    const max = computed(() =>
      niceMax(Math.max(0, ...columns.value.map((c) => Math.max(c.total, c.income || 0))))
    );
    const ticks = computed(() => [0, 0.25, 0.5, 0.75, 1].map((f) => f * max.value));
    const y = (v) => PAD.top + plotH - (Math.max(0, v) / max.value) * plotH;
    const bars = computed(() =>
      columns.value.map((col) => {
        const x = PAD.left + col.i * step.value + (step.value - barW.value) / 2;
        let acc = 0;
        const segs = col.parts.map((p, k) => {
          const bottom = y(acc);
          acc += p.value;
          const top = y(acc);
          const last = k === col.parts.length - 1;
          const h = bottom - top - (last ? 0 : GAP);
          return { key: p.id, color: p.color, faded: p.faded, path: segPath(x, top + (last ? 0 : GAP), barW.value, h, last) };
        });
        return {
          ...col, x, segs, top: y(col.total), hitX: PAD.left + col.i * step.value,
          incomeY: col.income ? y(col.income) : null,
        };
      })
    );
    const forecastBar = computed(() => bars.value.find((b) => b.forecast) || null);
    const tooltip = computed(() => {
      if (hover.value == null) return null;
      const col = columns.value[hover.value];
      if (!col) return null;
      const rows = col.parts.slice().sort((a, b) => b.value - a.value);
      const shown = rows.length > 7 ? rows.slice(0, 6) : rows;
      const rest = rows.slice(shown.length).reduce((x, r) => x + r.value, 0);
      const left = ((PAD.left + col.i * step.value + step.value / 2) / W.value) * 100;
      return {
        title: `${MONTHS_LONG[col.i % 12]} ${props.year + (col.i === 12 ? 1 : 0)}`,
        tag: col.forecast ? "Prognose" : col.future ? "erwartet" : "",
        total: euro(col.total), income: col.income ? euro(col.income) : "",
        rows: shown, rest,
        style: { left: `${Math.min(78, Math.max(22, left))}%` },
      };
    });
    const legend = computed(() => props.stacks.filter((s) => s.values.some((v) => v > 0)).slice().reverse());
    return {
      box, W, H, PAD, plotH, step, barW, ticks, y, bars, hover, tooltip, legend, forecastBar,
      MONTHS, shortEuro, euro, euro0,
    };
  },
  template: `
  <div class="haf-chart" ref="box">
    <svg :viewBox="'0 0 ' + W + ' ' + H" :width="W" :height="H" role="img" :aria-label="label + ' je Monat ' + year" @mouseleave="hover = null">
      <g class="grid">
        <g v-for="t in ticks" :key="t">
          <line :x1="PAD.left" :x2="W - PAD.right" :y1="y(t)" :y2="y(t)" :class="t === 0 ? 'base' : ''" />
          <text :x="PAD.left - 8" :y="y(t) + 4" text-anchor="end">{{ shortEuro(t) }}</text>
        </g>
      </g>
      <g v-for="b in bars" :key="b.i" :class="{ future: b.future && !b.forecast, dim: (hover != null && hover !== b.i) || (selected != null && hover == null && selected - 1 !== b.i) }" class="col">
        <path v-for="s in b.segs" :key="s.key" :d="s.path" :fill="s.color || 'var(--haf-neutral)'" :class="{ faded: s.faded }" />
      </g>
      <g v-if="forecastBar" class="fc-mark">
        <rect :x="forecastBar.x - 4" :y="forecastBar.top - 4" :width="barW + 8" :height="y(0) - forecastBar.top + 4" rx="6" />
        <text :x="Math.min(W - PAD.right - 56, Math.max(PAD.left + 56, forecastBar.x + barW / 2))" :y="Math.min(forecastBar.top, forecastBar.incomeY ?? forecastBar.top) - 10" text-anchor="middle">Prognose {{ euro0(forecastBar.total) }}</text>
      </g>
      <g class="income">
        <line v-for="b in bars.filter((x) => x.incomeY != null)" :key="'e' + b.i" :x1="b.hitX + 3" :x2="b.hitX + step - 3" :y1="b.incomeY" :y2="b.incomeY" />
      </g>
      <g class="xlabels">
        <text v-for="b in bars" :key="'l' + b.i" :x="b.hitX + step / 2" :y="H - 8" text-anchor="middle"
              :class="{ current: b.current, sel: selected === b.i + 1 }">{{ MONTHS[b.i % 12] }}<tspan v-if="b.i === 12" dx="3">{{ String(year + 1).slice(2) }}</tspan></text>
      </g>
      <rect v-for="b in bars" :key="'h' + b.i" :x="b.hitX" :y="PAD.top" :width="step" :height="plotH"
            fill="transparent" @mouseenter="hover = b.i" @click="b.i < 12 && $emit('pick', b.i + 1)" />
    </svg>
    <div v-if="tooltip" class="haf-tooltip" :style="tooltip.style">
      <div class="tt-title">{{ tooltip.title }}<span v-if="tooltip.tag" class="tt-tag">{{ tooltip.tag }}</span></div>
      <div class="tt-total">{{ tooltip.total }}</div>
      <div v-for="r in tooltip.rows" :key="r.id" class="tt-row">
        <span class="dot" :style="{ background: r.color || 'var(--haf-neutral)' }"></span>
        <span class="tt-name">{{ r.name }}</span><span class="tt-val">{{ euro(r.value) }}</span>
      </div>
      <div v-if="tooltip.rest" class="tt-row"><span class="dot" style="background: var(--haf-neutral)"></span><span class="tt-name">Übrige</span><span class="tt-val">{{ euro(tooltip.rest) }}</span></div>
      <div v-if="tooltip.income" class="tt-row tt-income"><span class="tt-name">Einnahmen</span><span class="tt-val">{{ tooltip.income }}</span></div>
    </div>
    <div class="haf-legend">
      <span v-for="s in legend" :key="s.id"><i class="sw" :class="{ faded: s.faded }" :style="{ background: s.color || 'var(--haf-neutral)' }"></i>{{ s.name }}</span>
      <span v-if="income"><i class="sw line"></i>Einnahmen</span>
      <span class="muted">blass = erwartet · Balken antippen: Monat ansehen</span>
    </div>
  </div>`,
};
