// Monats-Tempo: gebuchte Ausgaben im laufenden Monat Tag für Tag gegen den üblichen Verlauf der letzten Monate.
import { computed, onBeforeUnmount, onMounted, ref } from "./vendor/vue.esm-browser.prod.js";
import { euro0, percent } from "./format.js";

const H = 130;
const PAD = { top: 10, bottom: 20, left: 44, right: 10 };

function shortEuro(cents) {
  const e = cents / 100;
  if (Math.abs(e) >= 1000) return `${(e / 1000).toFixed(e >= 10000 ? 0 : 1).replace(".", ",")}k`;
  return `${Math.round(e)}`;
}

export const PaceChart = {
  props: {
    pace: { type: Object, required: true }, // { day, days, current[], typical[31], months_used }
    expected: { type: Number, default: 0 },
  },
  setup(props) {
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

    const now = computed(() => props.pace.current[props.pace.current.length - 1] || 0);
    const usual = computed(() => props.pace.typical[props.pace.day - 1] || 0);
    const diff = computed(() => (usual.value > 0 ? (now.value - usual.value) / usual.value : null));
    const verdict = computed(() => {
      const d = diff.value;
      if (d == null) return "";
      if (now.value <= 0) return "noch nichts gebucht";
      if (Math.abs(d) < 0.05) return "wie üblich";
      return `${percent(Math.abs(d))} ${d > 0 ? "über" : "unter"} üblich`;
    });
    const chart = computed(() => {
      const p = props.pace;
      const W = width.value;
      const typ = p.typical.slice(0, p.days);
      const max = Math.max(1, ...typ, ...p.current, props.expected) * 1.05;
      const plotW = W - PAD.left - PAD.right;
      const plotH = H - PAD.top - PAD.bottom;
      const x = (d) => PAD.left + ((d - 1) / Math.max(1, p.days - 1)) * plotW;
      const y = (v) => PAD.top + plotH - (v / max) * plotH;
      const line = (vals) => vals.map((v, i) => `${i ? "L" : "M"}${x(i + 1).toFixed(1)},${y(v).toFixed(1)}`).join("");
      const area = (vals) => `${line(vals)}L${x(vals.length).toFixed(1)},${y(0)}L${x(1)},${y(0)}Z`;
      const ticks = [0, max / 2, max].map((v) => ({ v, y: y(v) }));
      const days = [1, 10, 20, p.days].map((d) => ({ d, x: x(d) }));
      return {
        W, typical: line(typ), current: line(p.current), area: area(p.current), ticks, days,
        dot: { x: x(p.current.length), y: y(now.value) }, expY: props.expected > 0 ? y(props.expected) : null,
      };
    });
    return { box, chart, now, usual, diff, verdict, H, PAD, euro0, shortEuro };
  },
  template: `
  <div class="pace">
    <div class="pace-head"><span><b :class="diff > 0.05 ? 'warn' : diff < -0.05 ? 'income' : ''">{{ verdict }}</b>
      <span class="muted"> · üblich bis heute {{ euro0(usual) }}</span></span>
      <span class="muted small">Ø der letzten {{ pace.months_used }} {{ pace.months_used === 1 ? 'Monats' : 'Monate' }}</span></div>
    <div class="haf-chart" ref="box">
      <svg :viewBox="'0 0 ' + chart.W + ' ' + H" :width="chart.W" :height="H" role="img" aria-label="Ausgaben im Monat gegen den üblichen Verlauf">
        <g class="grid">
          <g v-for="t in chart.ticks" :key="t.v">
            <line :x1="PAD.left" :x2="chart.W - PAD.right" :y1="t.y" :y2="t.y" :class="t.v === 0 ? 'base' : ''" />
            <text :x="PAD.left - 6" :y="t.y + 4" text-anchor="end">{{ shortEuro(t.v) }}</text>
          </g>
          <text v-for="d in chart.days" :key="d.d" :x="d.x" :y="H - 5" text-anchor="middle">{{ d.d }}.</text>
        </g>
        <line v-if="chart.expY != null" class="pace-exp" :x1="PAD.left" :x2="chart.W - PAD.right" :y1="chart.expY" :y2="chart.expY" />
        <text v-if="chart.expY != null" class="pace-exp-l" :x="chart.W - PAD.right" :y="chart.expY - 4" text-anchor="end">erwartet {{ euro0(expected) }}</text>
        <path :d="chart.typical" class="pace-typ" />
        <path :d="chart.area" class="pace-area" />
        <path :d="chart.current" class="pace-now" />
        <circle :cx="chart.dot.x" :cy="chart.dot.y" r="4" class="pace-dot" />
      </svg>
    </div>
    <div class="haf-legend"><span><i class="sw" style="background: var(--haf-accent)"></i>dieser Monat</span>
      <span><i class="sw pace-sw-typ"></i>üblicher Verlauf</span></div>
  </div>`,
};
