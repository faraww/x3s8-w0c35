// Monatsverlauf als SVG-Säulendiagramm mit Hover-Tooltip.
import { computed, onBeforeUnmount, onMounted, ref } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS, MONTHS_LONG, euro } from "./format.js";

const H = 240;
const PAD = { top: 12, right: 8, bottom: 26, left: 52 };
const R = 4;

function niceMax(v) {
  if (v <= 0) return 100;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  for (const f of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (f * exp >= v) return f * exp;
  }
  return 10 * exp;
}

function barPath(x, y, w, h) {
  if (h <= 0) return "";
  const r = Math.min(R, h, w / 2);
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
    values: { type: Array, required: true }, // 12 Werte in Cent
    elapsed: { type: Number, default: 12 }, // Monate bis einschließlich laufendem Monat
    year: { type: Number, required: true },
    color: { type: String, default: "var(--haf-accent)" },
    breakdown: { type: Function, default: null }, // (monthIndex) -> [{name,color,value}]
    label: { type: String, default: "Ausgaben" },
  },
  setup(props) {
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
    const step = computed(() => (width.value - PAD.left - PAD.right) / 12);
    const barW = computed(() => Math.max(6, Math.min(40, step.value * 0.62)));

    const max = computed(() => niceMax(Math.max(0, ...props.values)));
    const ticks = computed(() => [0, 0.25, 0.5, 0.75, 1].map((f) => f * max.value));
    const y = (v) => PAD.top + plotH - (Math.max(0, v) / max.value) * plotH;
    const bars = computed(() =>
      props.values.map((v, i) => {
        const x = PAD.left + i * step.value + (step.value - barW.value) / 2;
        const top = y(v);
        return {
          i,
          x,
          path: barPath(x, top, barW.value, PAD.top + plotH - top),
          future: i >= props.elapsed,
          current: i === props.elapsed - 1 && props.elapsed < 12,
          hitX: PAD.left + i * step.value,
        };
      })
    );
    const tooltip = computed(() => {
      if (hover.value == null) return null;
      const i = hover.value;
      const rows = props.breakdown ? props.breakdown(i) : [];
      const left = ((PAD.left + i * step.value + step.value / 2) / W.value) * 100;
      return {
        title: `${MONTHS_LONG[i]} ${props.year}`,
        total: euro(props.values[i]),
        future: i >= props.elapsed,
        rows,
        style: { left: `${Math.min(80, Math.max(20, left))}%` },
      };
    });
    return { box, W, H, PAD, plotH, step, ticks, y, bars, hover, tooltip, MONTHS, shortEuro, euro };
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
      <g>
        <path v-for="b in bars" :key="b.i" :d="b.path" :fill="color"
              :class="{ future: b.future, dim: hover != null && hover !== b.i }" />
      </g>
      <g class="xlabels">
        <text v-for="b in bars" :key="'l' + b.i" :x="b.hitX + step / 2" :y="H - 8" text-anchor="middle"
              :class="{ current: b.current }">{{ MONTHS[b.i] }}</text>
      </g>
      <rect v-for="b in bars" :key="'h' + b.i" :x="b.hitX" :y="PAD.top" :width="step" :height="plotH"
            fill="transparent" @mouseenter="hover = b.i" @click="hover = hover === b.i ? null : b.i" />
    </svg>
    <div v-if="tooltip" class="haf-tooltip" :style="tooltip.style">
      <div class="tt-title">{{ tooltip.title }}<span v-if="tooltip.future" class="tt-tag">erwartet</span></div>
      <div class="tt-total">{{ tooltip.total }}</div>
      <div v-for="r in tooltip.rows" :key="r.name" class="tt-row">
        <span class="dot" :style="{ background: r.color || 'var(--haf-neutral)' }"></span>
        <span class="tt-name">{{ r.name }}</span><span class="tt-val">{{ euro(r.value) }}</span>
      </div>
    </div>
    <div class="haf-legend">
      <span><i class="sw" :style="{ background: color }"></i>bisher</span>
      <span><i class="sw future" :style="{ background: color }"></i>erwartet</span>
    </div>
  </div>`,
};
