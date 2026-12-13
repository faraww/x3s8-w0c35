// Ausgaben nach Person: Ring (Anteile), Zeilen mit Bereichs-Stapel je Person, Monatsverlauf je Person.
// Die Aufstellung zeigt immer alle Personen (auch bei Personenfilter); Antippen klappt die Bereiche einer Person auf,
// "nur diese Person" setzt den Personenfilter für die ganze Übersicht.
import { computed, ref } from "./vendor/vue.esm-browser.prod.js";
import { Donut } from "./donut.js";
import { MonthChart } from "./chart.js";
import { MONTHS_LONG, euro0, percent, remember } from "./format.js";

// Farben für Personen ohne eigene Farbe (Reihenfolge der Personen)
const PALETTE = ["#7FA3D1", "#D98C7A", "#B58FD1", "#8DB596", "#D1B36F", "#6FB7C4"];
const MAX_CATS = 6; // Segmente im Bereichs-Stapel, der Rest wird "Übrige"

export const PersonCard = {
  components: { Donut, MonthChart },
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const a = computed(() => s.analysis);
    const m = computed(() => s.month);
    const view = remember("haf-person-view", "share"); // share | months
    const open = ref(null);
    const key = (pid) => (pid == null ? "family" : pid);

    const rows = computed(() => {
      const list = a.value?.persons || [];
      let n = 0;
      const out = list.map((p) => {
        const color = p.id == null ? "var(--haf-accent)" : p.color || PALETTE[n++ % PALETTE.length];
        const total = m.value ? p.months[m.value - 1] || 0 : p.total;
        const prev = m.value ? null : p.prev_total; // Vergleich nur fürs ganze Jahr
        const cats = p.categories
          .map((c) => {
            const cat = s.category(c.id);
            return { id: c.id, name: cat?.name || "Ohne Bereich", color: cat?.color || null, total: m.value ? c.months[m.value - 1] || 0 : c.total };
          })
          .filter((c) => c.total > 0)
          .sort((x, y) => y.total - x.total);
        return { ...p, key: key(p.id), color, total, prev, cats };
      });
      const sum = out.reduce((x, r) => x + Math.max(0, r.total), 0);
      return out.map((r) => ({ ...r, share: sum ? r.total / sum : 0 })).filter((r) => r.total || r.prev);
    });
    const sum = computed(() => rows.value.reduce((x, r) => x + Math.max(0, r.total), 0));
    const maxRow = computed(() => Math.max(1, ...rows.value.map((r) => r.total)));
    const ring = computed(() => rows.value.map((r) => ({ id: r.key, name: r.name, color: r.color, total: r.total })));
    // Bereichs-Stapel: Breite relativ zur größten Person, Segmente in Bereichsfarben
    const segs = (r) => {
      const top = r.cats.slice(0, MAX_CATS);
      const rest = r.cats.slice(MAX_CATS).reduce((x, c) => x + c.total, 0);
      const list = rest > 0 ? [...top, { id: "rest", name: "Übrige", color: null, total: rest }] : top;
      return list.map((c) => ({ ...c, width: (100 * c.total) / maxRow.value }));
    };
    const stacks = computed(() =>
      rows.value.slice().sort((x, y) => y.total - x.total).map((r) => ({ id: r.key, name: r.name, color: r.color, values: r.months }))
    );
    const delta = (r) => {
      if (!r.prev) return null;
      const d = (r.total - r.prev) / r.prev;
      if (Math.abs(d) < 0.0005) return null;
      return { text: `${d > 0 ? "+" : "−"}${percent(Math.abs(d))}`, cls: d > 0 ? "up" : "down" };
    };
    const toggle = (k) => {
      open.value = open.value === k ? null : k;
    };
    const filterTo = (k) => {
      s.person = s.person === k ? null : k;
    };
    const periodLabel = computed(() => (m.value ? `${MONTHS_LONG[m.value - 1]} ${a.value.year}` : String(a.value?.year)));
    const prevLabel = computed(() => (a.value?.totals?.prev_has_actuals ? "Vorjahr" : "Vorjahresplan"));
    const pickMonth = (mm) => {
      s.month = s.month === mm ? null : mm;
    };
    return { s, a, m, view, open, rows, sum, ring, segs, stacks, delta, toggle, filterTo, periodLabel, prevLabel, pickMonth, euro0, percent };
  },
  template: `
  <section v-if="a && rows.length" class="haf-card persons-card">
    <header><h2>Ausgaben nach Person <span class="muted count">{{ periodLabel }}</span></h2>
      <span class="muted cat-head" v-if="view === 'share'">{{ m ? 'Monat' : 'Jahr · Ø Monat' }} · Anteil<template v-if="!m"> · {{ prevLabel }}</template></span>
      <div class="seg small">
        <button :class="{ on: view === 'share' }" @click="view = 'share'">Anteile</button>
        <button :class="{ on: view === 'months' }" @click="view = 'months'">Verlauf</button>
      </div>
    </header>
    <div v-if="view === 'share'" class="cats-wrap">
      <div class="ring-col">
        <Donut :categories="ring" :total="sum" :selected="open" :label="'Ausgaben ' + periodLabel" :fold="false" aria="Anteil der Personen an den Ausgaben" @select="toggle" />
        <p class="muted small ring-hint">Antippen: Bereiche der Person</p>
      </div>
      <div class="haf-cats">
        <template v-for="r in rows" :key="r.key">
          <button class="cat-row person-row" :class="{ open: open === r.key, filtered: s.person === r.key }" @click="toggle(r.key)">
            <span class="cat-name"><span class="dot" :style="{ background: r.color }"></span><span>{{ r.name }}</span></span>
            <span class="num strong">{{ euro0(r.total) }}</span>
            <span class="num avg">{{ m ? '' : euro0(r.total / 12) }}</span>
            <span class="num muted share">{{ percent(r.share) }}</span>
            <span class="num delta" :class="delta(r)?.cls">{{ m ? '' : delta(r)?.text || '' }}</span>
            <span class="p-stack" :aria-label="'Bereiche von ' + r.name">
              <span v-for="c in segs(r)" :key="String(c.id)" :style="{ width: c.width + '%', background: c.color || 'var(--haf-neutral)' }" :title="c.name + ': ' + euro0(c.total)"></span>
            </span>
          </button>
          <div v-if="open === r.key" class="cat-items p-items" :style="{ '--cat': r.color }">
            <div v-for="c in r.cats" :key="String(c.id)" class="p-cat">
              <span class="cat-name"><span class="dot" :style="{ background: c.color || 'var(--haf-neutral)' }"></span><span>{{ c.name }}</span></span>
              <span class="p-bar"><span :style="{ width: (r.total ? 100 * c.total / r.total : 0) + '%', background: c.color || 'var(--haf-neutral)' }"></span></span>
              <span class="num">{{ euro0(c.total) }}</span>
              <span class="num muted">{{ percent(r.total ? c.total / r.total : 0) }}</span>
            </div>
            <div class="p-foot">
              <span class="muted small" v-if="!m">fix {{ euro0(r.fixed) }} · variabel {{ euro0(r.variable) }}<template v-if="r.singles"> · davon Einzelausgaben {{ euro0(r.singles) }}</template></span>
              <span v-else></span>
              <button class="btn text small-btn" @click="filterTo(r.key)">{{ s.person === r.key ? 'Filter aufheben' : 'Übersicht nur für ' + r.name }}</button>
            </div>
          </div>
        </template>
      </div>
    </div>
    <MonthChart v-else :stacks="stacks" :elapsed="a.elapsed_months" :year="a.year" label="Ausgaben je Person" :selected="s.month" @pick="pickMonth" />
  </section>`,
};
