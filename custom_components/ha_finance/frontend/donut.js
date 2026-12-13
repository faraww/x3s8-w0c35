// Ringdiagramm der Bereiche: Anteil am Jahr, Summe in der Mitte, Antippen wählt den Bereich.
import { computed, ref } from "./vendor/vue.esm-browser.prod.js";
import { euro0, percent } from "./format.js";

const SIZE = 220;
const R_OUT = 104;
const R_IN = 66;
const GAP = 0.012; // Fuge zwischen den Segmenten (Bogenmaß)
const MIN_SHARE = 0.03; // kleinere Bereiche werden zu "Übrige"

function arc(a0, a1) {
  const p = (r, a) => `${SIZE / 2 + r * Math.sin(a)},${SIZE / 2 - r * Math.cos(a)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(R_OUT, a0)}A${R_OUT},${R_OUT} 0 ${large} 1 ${p(R_OUT, a1)}L${p(R_IN, a1)}A${R_IN},${R_IN} 0 ${large} 0 ${p(R_IN, a0)}Z`;
}

export const Donut = {
  props: {
    categories: { type: Array, required: true }, // [{id, name, color, total}], absteigend
    total: { type: Number, required: true },
    selected: { default: null },
    label: { type: String, default: "" },
    fold: { type: Boolean, default: true }, // kleine Anteile zu "Übrige" zusammenfassen
    aria: { type: String, default: "Anteil der Bereiche an den Ausgaben" },
  },
  emits: ["select"],
  setup(props, { emit }) {
    const hover = ref(null);
    const segments = computed(() => {
      const sum = props.categories.reduce((x, c) => x + Math.max(0, c.total), 0) || 1;
      const min = props.fold ? MIN_SHARE : 0;
      const big = props.categories.filter((c) => c.total > 0 && c.total / sum >= min);
      const small = props.categories.filter((c) => c.total > 0 && c.total / sum < min);
      const list = big.map((c) => ({ id: c.id, name: c.name, color: c.color, value: c.total }));
      if (small.length === 1) list.push({ id: small[0].id, name: small[0].name, color: small[0].color, value: small[0].total });
      else if (small.length > 1) {
        list.push({ id: "rest", name: `Übrige (${small.length})`, color: null, value: small.reduce((x, c) => x + c.total, 0) });
      }
      let angle = 0;
      return list.map((s) => {
        const span = (s.value / sum) * Math.PI * 2;
        const seg = { ...s, share: s.value / sum, path: arc(angle + GAP, Math.max(angle + GAP, angle + span - GAP)) };
        angle += span;
        return seg;
      });
    });
    const active = computed(() => segments.value.find((s) => s.id === (hover.value ?? props.selected)) || null);
    const pick = (s) => {
      if (s.id !== "rest") emit("select", s.id);
    };
    return { SIZE, segments, hover, active, pick, euro0, percent };
  },
  template: `
  <div class="haf-donut">
    <svg :viewBox="'0 0 ' + SIZE + ' ' + SIZE" role="img" :aria-label="aria" @mouseleave="hover = null">
      <path v-for="s in segments" :key="String(s.id)" :d="s.path" :fill="s.color || 'var(--haf-neutral)'"
            :class="{ dim: active && active.id !== s.id, pick: s.id !== 'rest' }"
            @mouseenter="hover = s.id" @click="pick(s)"><title>{{ s.name }}: {{ euro0(s.value) }} ({{ percent(s.share) }})</title></path>
      <text :x="SIZE / 2" :y="SIZE / 2 - 12" text-anchor="middle" class="d-label">{{ active ? active.name : label }}</text>
      <text :x="SIZE / 2" :y="SIZE / 2 + 14" text-anchor="middle" class="d-value">{{ euro0(active ? active.value : total) }}</text>
      <text v-if="active" :x="SIZE / 2" :y="SIZE / 2 + 34" text-anchor="middle" class="d-label">{{ percent(active.share) }}</text>
    </svg>
  </div>`,
};
