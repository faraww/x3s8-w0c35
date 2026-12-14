// Geldfluss: Einnahmen -> Fixkosten / Variabel / Übrig -> Bereiche (Sankey-Bild, Jahr oder gewählter Monat).
import { computed, onBeforeUnmount, onMounted, ref } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS_LONG, euro0, percent } from "./format.js";

const NODE_W = 10;
const GAP = 8; // Abstand zwischen Knoten einer Spalte
const ROW = 30; // Mindesthöhe je Knoten in der höchsten Spalte
const SLOT = 30; // Mindestplatz je Knoten (zwei Zeilen Beschriftung)
const MAX_SOURCES = 4;
const MAX_CATS = 7;
const VARIABLE_KINDS = ["variable", "cash"];

function fold(list, max, restName, restColor) {
  const sorted = list.filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= max) return sorted;
  const rest = sorted.slice(max - 1);
  return [
    ...sorted.slice(0, max - 1),
    { id: "rest", name: `${restName} (${rest.length})`, color: restColor, value: rest.reduce((x, r) => x + r.value, 0),
      fixed: rest.reduce((x, r) => x + (r.fixed || 0), 0), variable: rest.reduce((x, r) => x + (r.variable || 0), 0) },
  ];
}

function ribbon(x0, y0, x1, y1, h) {
  const xm = (x0 + x1) / 2;
  return `M${x0},${y0}C${xm},${y0} ${xm},${y1} ${x1},${y1}L${x1},${y1 + h}C${xm},${y1 + h} ${xm},${y0 + h} ${x0},${y0 + h}Z`;
}

export const FlowCard = {
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const a = computed(() => s.analysis);
    const m = computed(() => s.month);
    const box = ref(null);
    const width = ref(800);
    const hover = ref(null);
    let observer = null;
    onMounted(() => {
      observer = new ResizeObserver((e) => {
        const w = Math.round(e[0].contentRect.width);
        if (w > 0) width.value = w;
      });
      if (box.value) observer.observe(box.value);
    });
    onBeforeUnmount(() => observer && observer.disconnect());
    const pick = (months, total) => (m.value ? months[m.value - 1] || 0 : total);

    const model = computed(() => {
      if (!a.value) return null;
      // Bereiche mit fix/variabel-Anteil im Zeitraum
      const cats = (a.value.categories || []).map((c) => {
        let fixed = 0;
        for (const it of c.items) if (!VARIABLE_KINDS.includes(it.kind)) fixed += pick(it.months, it.total);
        const value = pick(c.months, c.total);
        return { id: c.id, name: c.name, color: c.color, value, fixed: Math.min(fixed, value), variable: Math.max(0, value - fixed) };
      });
      const right = fold(cats, MAX_CATS, "Übrige", null);
      const fixed = right.reduce((x, c) => x + c.fixed, 0);
      const variable = right.reduce((x, c) => x + c.variable, 0);
      const expenses = fixed + variable;
      const sources = fold((a.value.incomes || []).map((r) => ({ id: r.id, name: r.name, value: pick(r.months, r.total) })),
        MAX_SOURCES, "Weitere", null);
      const income = sources.reduce((x, r) => x + r.value, 0);
      if (expenses <= 0 && income <= 0) return null;
      const rest = income - expenses;
      const left = sources.map((r, i) => ({ ...r, color: `color-mix(in srgb, var(--haf-good) ${100 - i * 15}%, var(--haf-card))` }));
      if (rest < 0) left.push({ id: "deficit", name: "Fehlbetrag", value: -rest, color: "var(--haf-critical)" });
      const mid = [
        { id: "fixed", name: "Fixkosten", value: fixed, color: "color-mix(in srgb, var(--haf-accent) 90%, var(--haf-card))" },
        { id: "variable", name: "Variabel", value: variable, color: "color-mix(in srgb, var(--haf-accent) 55%, var(--haf-card))" },
      ].filter((n) => n.value > 0);
      if (rest > 0) mid.push({ id: "saved", name: "Übrig", value: rest, color: "var(--haf-good)" });
      // Wohin das Übrige geht: Sparen/Anlagen (Bereiche außerhalb der Auswertung), sonst bleibt es auf den Konten
      // (Saldo je Konto: Einnahmen + Umbuchungen − Ausgaben; etwa Privatkonten, deren Ausgaben nicht erfasst sind)
      const sinks = [];
      if (rest > 0) {
        const out = a.value.outside || {};
        const saved = Math.min(rest, Math.max(0, m.value ? (out.months || [])[m.value - 1] || 0 : out.expenses || 0));
        if (saved > 0) sinks.push({ id: "s-outside", name: "Sparen & Anlagen", value: saved, color: "var(--haf-good)", sink: true });
        const left2 = rest - saved;
        const accs = (a.value.accounts || []).filter((x) => x.balance > 0.5);
        const pos = accs.reduce((x, acc) => x + acc.balance, 0);
        if (left2 > 0 && pos > 0) {
          const shade = (i) => `color-mix(in srgb, var(--haf-good) ${70 - i * 12}%, var(--haf-card))`;
          const list = accs.sort((x, y) => y.balance - x.balance).map((acc, i) => ({
            id: "s-acc-" + acc.id, name: `bleibt auf ${acc.name}`, value: (left2 * acc.balance) / pos, color: shade(i), sink: true,
          }));
          sinks.push(...list.slice(0, 3));
          if (list.length > 3) sinks.push({ id: "s-acc-rest", name: "bleibt auf weiteren Konten", value: list.slice(3).reduce((x, r) => x + r.value, 0), color: shade(3), sink: true });
        } else if (left2 > 0) {
          sinks.push({ id: "s-open", name: "nicht verplant", value: left2, color: "color-mix(in srgb, var(--haf-good) 40%, var(--haf-card))", sink: true });
        }
      }
      return { left, mid, right: [...right, ...sinks], sinks, income, expenses, rest };
    });

    const layout = computed(() => {
      const md = model.value;
      if (!md) return null;
      const W = width.value;
      const narrow = W < 560;
      const labelL = narrow ? 0 : Math.min(150, W * 0.2);
      const labelR = Math.min(narrow ? 120 : 170, W * 0.32);
      const total = Math.max(md.income, md.expenses);
      const maxNodes = Math.max(md.left.length, md.mid.length, md.right.length);
      const H0 = Math.max(200, maxNodes * ROW + (maxNodes - 1) * GAP);
      const colX = [labelL, (W - labelR) / 2 + (narrow ? 0 : labelL / 2) - NODE_W / 2, W - labelR - NODE_W];
      // gemeinsamer Maßstab für alle Spalten (gleiche Bandbreite links und rechts), Spalten senkrecht mittig.
      // Jeder Knoten bekommt mindestens SLOT Platz, damit sich die Beschriftungen nicht überdecken.
      const usable = H0 - (maxNodes - 1) * GAP;
      const px = (v) => (v / total) * usable;
      const colH = (nodes) => nodes.reduce((x, n) => x + Math.max(SLOT, px(n.value)), 0) + (nodes.length - 1) * GAP;
      const H = Math.max(H0, colH(md.left), colH(md.mid), colH(md.right));
      const place = (nodes, x) => {
        let y = (H - colH(nodes)) / 2;
        return nodes.map((n) => {
          const h = Math.max(2, px(n.value));
          const slot = Math.max(SLOT, h);
          const top = y + (slot - h) / 2;
          const node = { ...n, x, y: top, h, inY: top, outY: top };
          y += slot + GAP;
          return node;
        });
      };
      const L = place(md.left, colX[0]);
      const M = place(md.mid, colX[1]);
      const R = place(md.right, colX[2]);
      const links = [];
      // links -> Mitte: jede Quelle anteilig auf Fixkosten, Variabel, Übrig
      const midSum = M.reduce((x, n) => x + n.value, 0) || 1;
      for (const src of L) {
        for (const dst of M) {
          const v = (src.value * dst.value) / midSum;
          const h = px(v);
          links.push({ key: `${src.id}-${dst.id}`, from: src.id, to: dst.id, value: v,
            path: ribbon(src.x + NODE_W, src.outY, dst.x, dst.inY, h), color: src.color });
          src.outY += h;
          dst.inY += h;
        }
      }
      // Mitte -> Bereiche: Fixkosten oben, Variabel darunter; Übrig -> Sparen bzw. Konten
      const midById = Object.fromEntries(M.map((n) => [n.id, n]));
      if (midById.saved) {
        for (const dst of R.filter((n) => n.sink)) {
          const h = px(dst.value);
          links.push({ key: `saved-${dst.id}`, from: "saved", to: dst.id, value: dst.value,
            path: ribbon(midById.saved.x + NODE_W, midById.saved.outY, dst.x, dst.inY, h), color: dst.color });
          midById.saved.outY += h;
          dst.inY += h;
        }
      }
      for (const part of ["fixed", "variable"]) {
        const src = midById[part];
        if (!src) continue;
        for (const dst of R.filter((n) => !n.sink)) {
          const v = dst[part];
          if (!(v > 0)) continue;
          const h = px(v);
          links.push({ key: `${part}-${dst.id}`, from: part, to: dst.id, value: v,
            path: ribbon(src.x + NODE_W, src.outY, dst.x, dst.inY, h), color: dst.color || "var(--haf-neutral)" });
          src.outY += h;
          dst.inY += h;
        }
      }
      return { W, H: H + 2, L, M, R, links, narrow, labelL };
    });

    const nodeName = (id) => {
      const md = model.value;
      return [...md.left, ...md.mid, ...md.right].find((n) => n.id === id)?.name || "";
    };
    const linked = (l) => hover.value == null || l.from === hover.value || l.to === hover.value;
    const periodLabel = computed(() => (m.value ? `${MONTHS_LONG[m.value - 1]} ${a.value.year}` : String(a.value?.year)));
    const share = (v) => (model.value?.income ? percent(v / model.value.income) : "");
    return { box, a, m, model, layout, hover, linked, nodeName, periodLabel, share, euro0, NODE_W };
  },
  template: `
  <section v-if="model" class="haf-card flow-card">
    <header><h2>Wohin das Geld geht <span class="muted count">{{ periodLabel }}</span></h2>
      <span class="muted small">Einnahmen {{ euro0(model.income) }} · Ausgaben {{ euro0(model.expenses) }} ·
        <b :class="model.rest < 0 ? 'negative' : 'income'">{{ model.rest < 0 ? 'Fehlbetrag' : 'übrig' }} {{ euro0(Math.abs(model.rest)) }}</b></span>
    </header>
    <div class="flow" ref="box">
      <svg v-if="layout" :viewBox="'0 0 ' + layout.W + ' ' + layout.H" :width="layout.W" :height="layout.H" role="img"
           aria-label="Geldfluss von den Einnahmen zu den Bereichen" @mouseleave="hover = null">
        <path v-for="l in layout.links" :key="l.key" :d="l.path" :fill="l.color" class="ribbon" :class="{ dim: !linked(l) }">
          <title>{{ nodeName(l.from) }} → {{ nodeName(l.to) }}: {{ euro0(l.value) }}</title></path>
        <g v-for="n in [...layout.L, ...layout.M, ...layout.R]" :key="n.id + n.x" @mouseenter="hover = n.id" @click="hover = hover === n.id ? null : n.id" class="node">
          <rect :x="n.x" :y="n.y" :width="NODE_W" :height="n.h" rx="3" :fill="n.color || 'var(--haf-neutral)'" />
          <rect :x="n.x - 4" :y="n.y" :width="NODE_W + 8" :height="Math.max(n.h, 16)" fill="transparent" />
        </g>
        <g class="labels">
          <text v-for="n in layout.L" :key="'l' + n.id" :x="layout.narrow ? n.x + NODE_W + 6 : n.x - 8" :y="n.y + n.h / 2"
                :text-anchor="layout.narrow ? 'start' : 'end'" dominant-baseline="middle">
            <tspan class="f-name">{{ n.name }}</tspan><tspan :x="layout.narrow ? n.x + NODE_W + 6 : n.x - 8" dy="1.2em" class="f-val">{{ euro0(n.value) }}</tspan></text>
          <text v-for="n in layout.M" :key="'m' + n.id" :x="n.x + NODE_W + 6" :y="n.y + n.h / 2" dominant-baseline="middle" class="f-mid">
            <tspan class="f-name">{{ n.name }}</tspan><tspan :x="n.x + NODE_W + 6" dy="1.2em" class="f-val">{{ euro0(n.value) }} · {{ share(n.value) }}</tspan></text>
          <text v-for="n in layout.R" :key="'r' + n.id" :x="n.x + NODE_W + 8" :y="n.y + n.h / 2" dominant-baseline="middle">
            <tspan class="f-name">{{ n.name }}</tspan><tspan :x="n.x + NODE_W + 8" dy="1.2em" class="f-val">{{ euro0(n.value) }}</tspan></text>
        </g>
      </svg>
    </div>
    <p class="muted small flow-hint">Breite = Betrag. Antippen hebt einen Weg hervor.<template v-if="model.sinks.some((x) => x.id.startsWith('s-acc'))"> „Bleibt auf …“: Geld, das auf dem Konto ankommt (Einnahmen, Umbuchungen), aber dort nicht als Ausgabe erfasst ist, z. B. weil Ausgaben vom Privatkonto fehlen.</template><template v-if="!m && a.elapsed_months < 12 && a.basis !== 'actual'"> Restliche Monate erwartet.</template></p>
  </section>`,
};
