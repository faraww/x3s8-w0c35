// Große Zahlungen voraus: Jahres-, Halbjahres- und Quartalsposten der nächsten 6 Monate und die monatliche Rücklage.
import { computed, ref } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS, MONTHS_LONG, displayName, euro, euro0 } from "./format.js";

export const UpcomingCard = {
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const up = computed(() => s.analysis?.upcoming || null);
    const open = ref(null);
    const months = computed(() => {
      if (!up.value) return [];
      return up.value.months.map((key) => {
        const [y, m] = key.split("-").map(Number);
        const items = up.value.items.filter((r) => r.month === key);
        const total = items.reduce((x, r) => x + r.amount, 0);
        return { key, y, m, label: MONTHS[m - 1], long: `${MONTHS_LONG[m - 1]} ${y}`, items, total };
      });
    });
    const max = computed(() => Math.max(1, up.value?.reserve || 0, ...months.value.map((x) => x.total)) * 1.1);
    const reservePct = computed(() => (100 * (up.value?.reserve || 0)) / max.value);
    const any = computed(() => months.value.some((x) => x.items.length));
    const pick = (key) => {
      open.value = open.value === key ? null : key;
    };
    const shown = computed(() => months.value.filter((x) => x.items.length && (open.value == null || open.value === x.key)));
    const cat = (id) => s.category(id) || { name: "Ohne Bereich", color: null };
    return { s, up, months, max, reservePct, any, open, pick, shown, cat, displayName, euro, euro0 };
  },
  template: `
  <section v-if="up && (any || up.reserve > 0)" class="haf-card upcoming-card">
    <header><h2>Große Zahlungen voraus</h2><span class="muted small">Jahres-, Halbjahres- und Quartalsposten</span></header>
    <div class="up-top">
      <div class="up-reserve">
        <div class="kpi-label">Monatlich zurücklegen</div>
        <div class="kpi-value">{{ euro0(up.reserve) }}</div>
        <div class="kpi-sub">deckt {{ euro0(up.year) }} im Jahr, ohne Loch im Fälligkeitsmonat</div>
        <div class="kpi-sub up-legend"><i></i>Rücklage pro Monat</div>
      </div>
      <div class="up-bars" role="img" aria-label="Fällige Beträge der nächsten Monate">
        <button v-for="mo in months" :key="mo.key" class="up-col" :class="{ on: open === mo.key, none: !mo.items.length }" @click="pick(mo.key)">
          <span class="up-val">{{ mo.total ? euro0(mo.total) : '' }}</span>
          <span class="up-bar"><span :class="{ over: mo.total > up.reserve }" :style="{ height: (100 * mo.total / max) + '%' }"></span><i class="up-res" :style="{ bottom: reservePct + '%' }"></i></span>
          <span class="up-m">{{ mo.label }}</span>
        </button>
      </div>
    </div>
    <div class="up-list">
      <template v-for="mo in shown" :key="mo.key">
        <div class="up-month"><span>{{ mo.long }}</span><span class="num strong">{{ euro0(mo.total) }}</span></div>
        <div v-for="r in mo.items" :key="r.id + mo.key" class="up-row">
          <span class="cat-name"><span class="dot" :style="{ background: cat(r.category_id).color || 'var(--haf-neutral)' }"></span>
            <span>{{ displayName(r.name) }}</span>
            <span v-if="r.person_id != null" class="tag">{{ s.personName(r.person_id) }}</span>
            <span v-if="r.paid" class="tag paid">bezahlt</span></span>
          <span class="muted small">{{ cat(r.category_id).name }}</span>
          <span class="num">{{ euro(r.amount) }}</span>
        </div>
      </template>
      <p v-if="!any" class="muted small">In den nächsten 6 Monaten ist keine große Zahlung fällig.</p>
    </div>
  </section>`,
};
