// Übersicht: Kennzahlen, Monatsverlauf, Bereiche, Prognose, Konten.
import { computed, onMounted, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { MonthChart } from "./chart.js";
import { ForecastCard } from "./forecast.js";
import { Donut } from "./donut.js";
import { YearTable } from "./table.js";
import { PersonCard } from "./persons.js";
import { FlowCard } from "./flow.js";
import { BalanceCard } from "./balance.js";
import { SavingsCard } from "./savings.js";
import { PaceChart } from "./pace.js";
import { UpcomingCard } from "./upcoming.js";
import { MONTHS, MONTHS_LONG, dateLabel, displayName, euro, euro0, percent, remember, txKey, txTitle as bookingTitle } from "./format.js";

export const Overview = {
  components: { MonthChart, ForecastCard, Donut, YearTable, PersonCard, FlowCard, BalanceCard, SavingsCard, PaceChart, UpcomingCard },
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const expanded = ref(null);
    const openAccounts = remember("haf-open-accounts", true);
    const chartView = remember("haf-chart-view", "chart"); // chart | table
    const fixedOpen = remember("haf-fixed-open", false);
    // Aufgaben: was noch zu tun ist (Steuer ungeprüft, Import überfällig)
    const extra = ref({ taxOpen: 0, stale: [] });
    const loadExtra = async () => {
      try {
        const [tax, runs] = await Promise.all([s.call("tax_review", { year: s.year }), s.call("import_runs")]);
        const last = {};
        for (const r of runs) if (!last[r.account_id] || r.at > last[r.account_id]) last[r.account_id] = r.at;
        const stale = [];
        for (const acc of s.data?.accounts || []) {
          if (!last[acc.id]) continue; // nie importiert: kein Hinweis
          const days = Math.floor((Date.now() - new Date(last[acc.id]).getTime()) / 86400000);
          if (days >= 35) stale.push({ name: acc.name, weeks: Math.floor(days / 7) });
        }
        extra.value = { taxOpen: tax.items.length + tax.transactions.length, stale };
      } catch (_e) { /* Hinweise sind optional */ }
    };
    onMounted(loadExtra);
    watch(() => [s.year, s.revision], loadExtra);
    const cm = computed(() => s.analysis?.current_month || null);
    const cmPct = computed(() => (cm.value && cm.value.expected > 0 ? Math.min(100, (100 * cm.value.booked) / cm.value.expected) : 0));
    const openTax = () => {
      s.settingsTab = "tax";
      s.view = "settings";
    };
    const a = computed(() => s.analysis);
    const t = computed(() => a.value?.totals);
    // Monat (1-12) oder ganzes Jahr
    const m = computed(() => s.month);
    const val = (months, total) => (m.value ? months[m.value - 1] || 0 : total);
    const prevVal = (months, prevTotal) => (m.value ? (m.value > 1 ? months[m.value - 2] || 0 : null) : prevTotal);
    const periodLabel = computed(() => (m.value ? `${MONTHS_LONG[m.value - 1]} ${a.value.year}` : String(a.value.year)));
    const monthKpi = computed(() => {
      if (!m.value || !t.value) return null;
      const i = m.value - 1;
      const exp = t.value.months[i];
      const inc = t.value.income_months[i];
      const net = ((t.value.transfers_in_months || [])[i] || 0) - ((t.value.transfers_out_months || [])[i] || 0);
      return { exp, inc, rest: inc - exp + net, prev: i > 0 ? t.value.months[i - 1] : null, avg: t.value.avg_month, future: i >= a.value.elapsed_months };
    });

    const focus = computed(() =>
      s.focusCategory != null ? a.value?.categories.find((c) => c.id === s.focusCategory) : null
    );
    // im geöffneten Bereich angetippter Posten ("single" = Einzelausgaben)
    const focusItem = ref(null);
    const focusPart = computed(() => {
      const c = focus.value;
      if (!c || focusItem.value == null) return null;
      if (focusItem.value === "single") return { name: "Einzelausgaben", months: c.singles.months };
      const it = c.items.find((x) => x.id === focusItem.value);
      return it ? { name: displayName(it.name), months: it.months } : null;
    });
    const pickItem = (id) => {
      focusItem.value = focusItem.value === id ? null : id;
      drillMonth.value = null;
    };
    // Ring: Bereiche -> Posten -> Monate -> Buchungen
    const drillMonth = ref(null);
    const drillTx = ref([]);
    const shade = (color, pct) => `color-mix(in srgb, ${color || "var(--haf-neutral)"} ${pct}%, var(--haf-card))`;
    const ring = computed(() => {
      const c = focus.value;
      if (!c || (m.value && focusPart.value && false)) {
        return { level: 1, label: `Ausgaben ${periodLabel.value}`, total: categories.value.reduce((x, c) => x + Math.max(0, c.total), 0), fold: true, selected: null,
          segments: categories.value.map((x) => ({ id: x.id, name: x.name, color: x.color, total: x.total })) };
      }
      if (!focusPart.value) {
        const cat = categories.value.find((x) => x.id === c.id) || c;
        const parts = itemsOf(c).map((it) => ({ id: it.id, name: displayName(it.name), total: it.total }));
        if (singlesOf(c)) parts.push({ id: "single", name: "Einzelausgaben", total: singlesOf(c) });
        parts.sort((x, y) => y.total - x.total);
        return { level: 2, label: c.name, total: cat.total, fold: true, selected: null,
          segments: parts.map((x, i) => ({ ...x, color: shade(c.color, Math.max(35, 100 - i * 11)) })) };
      }
      if (m.value) {
        // im Monat: Posten bleibt im Ring markiert, Buchungen stehen in der Liste
        const cat = categories.value.find((x) => x.id === c.id) || c;
        const parts = itemsOf(c).map((it) => ({ id: it.id, name: displayName(it.name), total: it.total }));
        if (singlesOf(c)) parts.push({ id: "single", name: "Einzelausgaben", total: singlesOf(c) });
        parts.sort((x, y) => y.total - x.total);
        return { level: 2, label: c.name, total: cat.total, fold: true, selected: focusItem.value,
          segments: parts.map((x, i) => ({ ...x, color: shade(c.color, Math.max(35, 100 - i * 11)) })) };
      }
      const months = focusPart.value.months;
      return { level: 3, label: focusPart.value.name, total: months.reduce((x, v) => x + v, 0), fold: false, selected: drillMonth.value,
        segments: months.map((v, i) => ({ id: i + 1, name: MONTHS_LONG[i], total: v, color: shade(c.color, i % 2 ? 62 : 100) })) };
    });
    const loadDrill = async () => {
      drillTx.value = [];
      if (drillMonth.value == null || !focus.value) return;
      try {
        const rows = await s.call("transactions", { year: a.value.year, month: drillMonth.value, parts: true });
        const cat = focus.value.id;
        drillTx.value = rows.filter((r) => focusItem.value === "single"
          ? r.item_id == null && r.category_id === cat && r.type === "expense"
          : r.item_id === focusItem.value);
      } catch (err) {
        s.notify(err.message || "Fehler");
      }
    };
    watch(() => [drillMonth.value, focusItem.value, s.revision], loadDrill);
    const ringSelect = (id) => {
      if (ring.value.level === 1) toggle({ id });
      else if (ring.value.level === 2) {
        pickItem(id);
        if (m.value) drillMonth.value = null; // im Monat zeigt die Liste darunter schon die Buchungen
      }
      else drillMonth.value = drillMonth.value === id ? null : id;
    };
    const ringBack = () => {
      if (drillMonth.value != null) drillMonth.value = null;
      else if (focusItem.value != null) focusItem.value = null;
      else if (focus.value) toggle(focus.value);
    };
    const drillSum = computed(() => drillTx.value.reduce((x, r) => x + r.amount, 0));
    const drillPlan = computed(() => (drillMonth.value != null && focusPart.value ? focusPart.value.months[drillMonth.value - 1] : 0));
    // Stapel: größter Bereich unten; Farbe folgt dem Bereich, nicht dem Rang
    const stacks = computed(() => {
      const cats = (a.value?.categories || []).filter((c) => c.total > 0);
      if (focus.value && focusPart.value) {
        // gewählter Posten in voller Farbe unten, der Rest des Bereichs ausgegraut darüber
        const part = focusPart.value;
        return [
          { id: "part", name: part.name, color: focus.value.color, values: part.months },
          { id: "rest", name: `Übrige in ${focus.value.name}`, color: focus.value.color, faded: true,
            values: focus.value.months.map((v, i) => Math.max(0, v - (part.months[i] || 0))) },
        ];
      }
      const list = focus.value ? [focus.value] : cats.slice().sort((x, y) => y.total - x.total);
      return list.map((c) => ({ id: c.id, name: c.name, color: c.color, values: c.months }));
    });
    // Prognose für den nächsten Monat (nur im laufenden Jahr)
    const forecast = computed(() => {
      const m = s.forecast?.months?.[0];
      const now = new Date();
      if (!m || !a.value || a.value.year !== now.getFullYear()) return null;
      const [fy, fm] = m.key.split("-").map(Number);
      const parts = {};
      for (const c of m.categories || []) parts[c.id] = c.value;
      return { index: fy > a.value.year ? 12 : fm - 1, key: m.key, total: m.total, parts };
    });

    const categories = computed(() => {
      const rows = (a.value?.categories || []).map((c) => ({
        ...c, year_total: c.total, total: val(c.months, c.total), prev_total: prevVal(c.months, c.prev_total),
      }));
      const sum = rows.reduce((x, c) => x + Math.max(0, c.total), 0);
      return rows.filter((c) => c.total || c.prev_total).map((c) => ({ ...c, share: sum ? c.total / sum : 0 }))
        .sort((x, y) => y.total - x.total);
    });
    const itemsOf = (c) => c.items.map((it) => ({ ...it, total: val(it.months, it.total) }))
      .filter((it) => !m.value || it.total).sort((x, y) => y.total - x.total);
    const singlesOf = (c) => val(c.singles.months, c.singles.total);
    // Buchungen des aufgeklappten Bereichs (Jahr oder Monat), optional nur ein Posten
    const catTx = ref([]);
    const txLimit = ref(25);
    const loadCatTx = async () => {
      catTx.value = [];
      txLimit.value = 25;
      if (expanded.value == null || !a.value) return;
      try {
        const rows = await s.call("transactions", { year: a.value.year, month: m.value || undefined, parts: true });
        catTx.value = rows.filter((r) => r.category_id === expanded.value);
      } catch (err) {
        s.notify(err.message || "Fehler");
      }
    };
    watch(() => [expanded.value, m.value, a.value?.year, s.revision], loadCatTx);
    const shownTx = computed(() => {
      if (focusItem.value == null) return catTx.value;
      if (focusItem.value === "single") return catTx.value.filter((r) => r.item_id == null);
      return catTx.value.filter((r) => r.item_id === focusItem.value);
    });
    const shownSum = computed(() => shownTx.value.reduce((x, r) => x + (r.type === "income" ? -r.amount : r.amount), 0));
    const itemLabel = (id) => displayName(s.data?.items.find((i) => i.id === id)?.name || "");
    const txTitle = (r) => bookingTitle(r, itemLabel(r.item_id));
    const txSub = (r) => [r.counterparty && r.counterparty !== txTitle(r) ? r.counterparty : "", r.item_id ? itemLabel(r.item_id) : "Einzelausgabe",
      s.accountName(r.account_id), r.part ? `Teil von ${euro(r.full_amount)}` : ""].filter(Boolean).join(" · ");
    // monatliche Fixkosten nach Bereich
    const fixed = computed(() => a.value?.monthly_fixed || null);
    const fixedGroups = computed(() => {
      const groups = new Map();
      for (const it of fixed.value?.items || []) {
        const c = s.category(it.category_id) || { id: null, name: "Ohne Bereich", color: null };
        if (!groups.has(c.id)) groups.set(c.id, { id: c.id, name: c.name, color: c.color, items: [], total: 0 });
        const g = groups.get(c.id);
        g.items.push(it);
        g.total += it.amount;
      }
      return [...groups.values()].sort((x, y) => y.total - x.total);
    });
    // ausgeblendete Bereiche/Posten
    const hidePanel = ref(false);
    const dueHints = computed(() => (a.value?.hints.due_unknown || [])
      .filter((id) => s.data?.items.find((i) => i.id === id)?.kind === "fixed"));
    const allCats = computed(() => (s.data?.categories || []).filter((c) => !c.excluded));
    const hiddenList = computed(() => [
      ...s.hideCats.map((id) => ({ key: "c" + id, name: s.category(id)?.name || "Bereich", toggle: () => s.toggleHiddenCat(id) })),
      ...s.hideItems.map((id) => ({ key: "i" + id, name: displayName(s.data?.items.find((i) => i.id === id)?.name || "Posten"),
        toggle: () => s.toggleHiddenItem(id) })),
    ]);
    const openTx = ref(null);
    // Buchungsliste direkt unter dem gewählten Posten (bzw. den Einzelausgaben), sonst am Ende
    const txOrder = (c) => {
      const list = itemsOf(c);
      if (focusItem.value === "single") return 2 * list.length + 1;
      const idx = list.findIndex((it) => it.id === focusItem.value);
      return idx >= 0 ? 2 * idx + 1 : 2 * list.length + 2;
    };
    const pickMonth = (mm) => {
      s.month = s.month === mm ? null : mm;
    };


    const delta = (c) => {
      if (!c.prev_total) return null;
      const d = (c.total - c.prev_total) / c.prev_total;
      if (Math.abs(d) < 0.0005) return null; // unverändert: nichts anzeigen
      return { text: `${d > 0 ? "+" : "−"}${percent(Math.abs(d))}`, cls: d > 0 ? "up" : "down" };
    };
    const prevLabel = computed(() => (s.month ? "Vormonat" : t.value?.prev_has_actuals ? "Vorjahr" : "Vorjahresplan"));
    const totalDelta = computed(() => {
      if (!t.value?.prev_expenses_year) return null;
      return delta({ total: t.value.expenses_year, prev_total: t.value.prev_expenses_year });
    });

    const soFarLabel = computed(() => {
      const e = a.value?.elapsed_months ?? 0;
      if (e === 0) return "noch nicht begonnen";
      if (e === 12) return "ganzes Jahr";
      return `Jan – ${MONTHS_LONG[e - 1]}`;
    });

    const toggle = (c) => {
      expanded.value = expanded.value === c.id ? null : c.id;
      s.focusCategory = expanded.value;
      focusItem.value = null;
      drillMonth.value = null;
    };
    const openItem = (row) => {
      const item = s.data?.items.find((i) => i.id === row.id);
      if (item) s.editor = { item };
    };
    const showHint = (kind) => {
      s.itemFilter = kind;
      s.view = "items";
    };
    // Konten der Reihe nach, jede Kreditkarte direkt unter ihrem Konto
    const accountRows = computed(() => {
      const list = a.value?.accounts || [];
      return list.filter((x) => x.parent_id == null).flatMap((x) => {
        const cards = list.filter((c) => c.parent_id === x.id);
        return x.id == null || !cards.length ? [x] : [{ ...x, cards: cards.length }, ...cards];
      });
    });
    const signed = (v) => `${v < 0 ? "−" : ""}${euro(Math.abs(v))}`;

    return {
      s, a, t, focus, stacks, forecast, categories, delta, totalDelta, prevLabel, openAccounts,
      soFarLabel, txOrder, hidePanel, allCats, hiddenList, dueHints, fixed, fixedGroups, fixedOpen, m, periodLabel, monthKpi, itemsOf, singlesOf, shownTx, shownSum, txLimit, txTitle, txSub, txKey, openTx, pickMonth, expanded, toggle, openItem, showHint, focusItem, focusPart, pickItem, ring, ringSelect, ringBack, drillMonth, drillTx, drillSum, drillPlan, MONTHS, dateLabel, chartView, extra, cm, cmPct, openTax, MONTHS_LONG, euro, euro0, percent, displayName, signed, accountRows,
    };
  },
  template: `
  <div v-if="a" class="haf-overview">
    <div v-if="hiddenList.length" class="hidden-bar">
      <ha-icon icon="mdi:eye-off-outline"></ha-icon><span>Ausgeblendet:</span>
      <button v-for="h in hiddenList" :key="h.key" class="chip" @click="h.toggle()" :title="'wieder einblenden'">{{ h.name }} <ha-icon icon="mdi:close"></ha-icon></button>
      <button class="btn text small-btn" @click="s.setHidden([], [])">alle einblenden</button>
    </div>
    <section v-if="cm && (!m || m === cm.month)" class="haf-card month-hero">
      <div class="mh-top"><span class="kpi-label">{{ MONTHS_LONG[cm.month - 1] }} bisher</span>
        <span class="muted">erwartet {{ euro0(cm.expected) }}</span></div>
      <div class="mh-value">{{ euro0(cm.booked) }}</div>
      <div class="mh-bar" role="progressbar" :aria-valuenow="Math.round(cmPct)" aria-valuemin="0" aria-valuemax="100"><span :style="{ width: cmPct + '%' }" :class="{ over: cm.booked > cm.expected }"></span></div>
      <PaceChart v-if="a.pace" :pace="a.pace" :expected="cm.expected" />
    </section>

    <div v-if="monthKpi" class="haf-kpis">
      <div class="kpi main">
        <div class="kpi-label">Ausgaben {{ periodLabel }}<span v-if="a.basis === 'actual'"> (gebucht)</span><span v-else-if="monthKpi.future"> (erwartet)</span></div>
        <div class="kpi-value">{{ euro0(monthKpi.exp) }}</div>
        <div class="kpi-sub" v-if="monthKpi.prev != null">Vormonat {{ euro0(monthKpi.prev) }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Einnahmen</div>
        <div class="kpi-value">{{ euro0(monthKpi.inc) }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">{{ monthKpi.rest < 0 ? 'Fehlbetrag' : 'Übrig' }}</div>
        <div class="kpi-value" :class="{ negative: monthKpi.rest < 0 }">{{ euro0(Math.abs(monthKpi.rest)) }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Ø Monat {{ a.year }}</div>
        <div class="kpi-value">{{ euro0(monthKpi.avg) }}</div>
        <div class="kpi-sub"><button class="btn text small-btn" @click="s.month = null">ganzes Jahr ansehen</button></div>
      </div>
    </div>
    <div v-else class="haf-kpis">
      <div class="kpi main">
        <div class="kpi-label">Ausgaben {{ a.year }}<span v-if="a.basis === 'actual'"> (gebucht)</span><span v-else-if="a.elapsed_months < 12 && a.elapsed_months > 0"> (erwartet)</span></div>
        <div class="kpi-value">{{ euro0(t.expenses_year) }}</div>
        <div class="kpi-sub" v-if="totalDelta">
          <span :class="'delta ' + totalDelta.cls">{{ totalDelta.text }}</span> zum {{ prevLabel }} ({{ euro0(t.prev_expenses_year) }})
        </div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Bisher</div>
        <div class="kpi-value">{{ euro0(t.expenses_so_far) }}</div>
        <div class="kpi-sub">{{ soFarLabel }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Ø pro Monat</div>
        <div class="kpi-value">{{ euro0(t.avg_month) }}</div>
        <div class="kpi-sub">davon fix {{ percent(t.expenses_year ? t.fixed_year / t.expenses_year : 0) }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">{{ t.balance_year < 0 ? 'Fehlbetrag' : 'Übrig' }} im Jahr</div>
        <div class="kpi-value" :class="{ negative: t.balance_year < 0 }">{{ euro0(Math.abs(t.balance_year)) }}</div>
        <div class="kpi-sub">Einnahmen {{ euro0(t.income_year) }}</div>
      </div>
    </div>

    <section v-if="dueHints.length || a.hints.no_amount.length || (a.hints.never_booked || []).length || extra.taxOpen || extra.stale.length" class="haf-card tasks">
      <header><h2>Zu erledigen</h2></header>
      <button v-if="dueHints.length" class="task" @click="showHint('due_unknown')">
        <ha-icon icon="mdi:calendar-question"></ha-icon><span>{{ dueHints.length }} Posten ohne Fälligkeitsmonat zuordnen</span><ha-icon icon="mdi:chevron-right"></ha-icon></button>
      <button v-if="a.hints.no_amount.length" class="task" @click="showHint('no_amount')">
        <ha-icon icon="mdi:help-circle-outline"></ha-icon><span>{{ a.hints.no_amount.length }} Posten ohne Betrag</span><ha-icon icon="mdi:chevron-right"></ha-icon></button>
      <button v-if="(a.hints.never_booked || []).length" class="task" @click="showHint('never_booked')">
        <ha-icon icon="mdi:link-variant-off"></ha-icon><span>{{ a.hints.never_booked.length }} Posten nie gebucht – zuordnen oder archivieren?</span><ha-icon icon="mdi:chevron-right"></ha-icon></button>
      <button v-if="extra.taxOpen" class="task" @click="openTax">
        <ha-icon icon="mdi:file-document-check-outline"></ha-icon><span>{{ extra.taxOpen }} Einträge für die Steuer {{ a.year }} prüfen</span><ha-icon icon="mdi:chevron-right"></ha-icon></button>
      <button v-for="st in extra.stale" :key="st.name" class="task" @click="s.importOpen = true">
        <ha-icon icon="mdi:bank-transfer-in"></ha-icon><span>{{ st.name }}: Kontoauszug seit {{ st.weeks }} Wochen nicht importiert</span><ha-icon icon="mdi:chevron-right"></ha-icon></button>
    </section>

    <section class="haf-card">
      <header>
        <h2>Monatsverlauf<span v-if="focus" class="chip" @click="toggle(focus)">
          <span class="dot" :style="{ background: focus.color }"></span>{{ focus.name }}<template v-if="focusPart"> › {{ focusPart.name }}</template> ✕</span></h2>
        <div class="seg small">
          <button :class="{ on: chartView === 'chart' }" @click="chartView = 'chart'">Diagramm</button>
          <button :class="{ on: chartView === 'table' }" @click="chartView = 'table'">Tabelle</button>
        </div>
      </header>
      <MonthChart v-if="chartView === 'chart'" :stacks="stacks" :elapsed="a.elapsed_months" :year="a.year"
                  :income="focus ? null : t.income_months" :forecast="focus || a.basis === 'actual' ? null : forecast"
                  :selected="s.month" @pick="pickMonth" />
      <YearTable v-else :store="s" embedded />
    </section>

    <FlowCard :store="s" />
    <BalanceCard :store="s" />

    <SavingsCard :store="s" />

    <section v-if="fixed && fixed.items.length" class="haf-card fixed-card">
      <header><h2>Monatliche Fixkosten</h2><span class="muted small">nur Posten, die jeden Monat abgebucht werden</span></header>
      <div class="fixed-kpis">
        <div><div class="kpi-label">Fixkosten pro Monat</div><div class="kpi-value">{{ euro0(fixed.total) }}</div>
          <div class="kpi-sub">{{ fixed.items.length }} Posten</div></div>
        <div v-if="fixed.income"><div class="kpi-label">Feste Einnahmen</div><div class="kpi-value">{{ euro0(fixed.income) }}</div>
          <div class="kpi-sub">Fixkosten = {{ percent(fixed.total / fixed.income) }}</div></div>
        <div v-if="fixed.income"><div class="kpi-label">Bleibt für alles andere</div>
          <div class="kpi-value" :class="{ negative: fixed.income < fixed.total }">{{ euro0(fixed.income - fixed.total) }}</div>
          <div class="kpi-sub">Einkauf, Reisen, Einmaliges …</div></div>
      </div>
      <button class="btn text" @click="fixedOpen = !fixedOpen">{{ fixedOpen ? 'Liste ausblenden' : 'Alle Posten anzeigen' }}</button>
      <div v-if="fixedOpen" class="fixed-list">
        <template v-for="g in fixedGroups" :key="g.id">
          <div class="fixed-group"><span class="dot" :style="{ background: g.color || 'var(--haf-neutral)' }"></span><span>{{ g.name }}</span><span class="num strong">{{ euro(g.total) }}</span></div>
          <div v-for="it in g.items" :key="it.id" class="fixed-row" :style="{ '--cat': g.color || 'var(--haf-neutral)' }">
            <span class="item-name">{{ displayName(it.name) }}
              <span v-if="it.person_id != null" class="tag">{{ s.personName(it.person_id) }}</span>
              <span v-if="s.isCashAccount(it.account_id)" class="tag cash">bar</span>
              <span v-if="it.source === 'plan'" class="tag soft" title="noch keine Abbuchung – Planwert">Plan</span>
            </span>
            <span class="num">{{ euro(it.amount) }}</span>
          </div>
        </template>
      </div>
    </section>

    <UpcomingCard :store="s" />

    <section class="haf-card">
      <header><h2>Bereiche <span class="muted count">{{ periodLabel }}</span></h2>
        <span class="muted cat-head">{{ m ? 'Monat' : 'Jahr · Ø Monat' }} · Anteil · {{ prevLabel }}</span>
        <button class="btn text small-btn" @click="hidePanel = !hidePanel"><ha-icon icon="mdi:eye-off-outline"></ha-icon>Ausblenden</button></header>
      <div v-if="hidePanel" class="hide-panel">
        <span class="muted small">Antippen blendet einen Bereich aus allen Summen aus (nur auf diesem Gerät). Einzelne Posten blendest du im aufgeklappten Bereich mit <ha-icon icon="mdi:eye-off-outline"></ha-icon> aus.</span>
        <div class="chips">
          <button v-for="c in allCats" :key="c.id" class="chip" :class="{ off: s.hideCats.includes(c.id) }" @click="s.toggleHiddenCat(c.id)">
            <span class="dot" :style="{ background: c.color || 'var(--haf-neutral)' }"></span>{{ c.name }}</button>
        </div>
      </div>
      <div class="cats-wrap">
      <div class="ring-col">
        <Donut :categories="ring.segments" :total="ring.total" :selected="ring.selected" :label="ring.label" :fold="ring.fold" @select="ringSelect" />
        <button v-if="ring.level > 1" class="btn text ring-back" @click="ringBack"><ha-icon icon="mdi:arrow-left"></ha-icon>{{ drillMonth != null ? focusPart.name : ring.level === 3 ? focus.name : 'Alle Bereiche' }}</button>
        <p v-else class="muted small ring-hint">{{ m ? 'Antippen: Bereich → Posten → Buchungen' : 'Antippen: Bereich → Posten → Monat → Buchungen' }}</p>
      </div>
      <div class="haf-cats">
        <template v-for="c in categories" :key="c.id">
          <button class="cat-row" :class="{ open: expanded === c.id }" @click="toggle(c)">
            <span class="cat-name"><span class="dot" :style="{ background: c.color || 'var(--haf-neutral)' }"></span><span>{{ c.name }}</span></span>
            <span class="num strong">{{ euro0(c.total) }}</span>
            <span class="num avg">{{ m ? '' : euro0(c.total / 12) }}</span>
            <span class="num muted share">{{ percent(c.share) }}</span>
            <span class="num delta" :class="delta(c)?.cls">{{ delta(c)?.text || '' }}</span>
          </button>
          <div v-if="expanded === c.id" class="cat-items" :style="{ '--cat': c.color || 'var(--haf-neutral)' }">
            <div v-for="(it, idx) in itemsOf(c)" :key="it.id" class="item-row" :class="{ on: focusItem === it.id }" :style="{ order: 2 * idx }" @click="pickItem(it.id)" title="Anteil im Monatsverlauf hervorheben">
              <span class="item-name">{{ displayName(it.name) }}
                <span v-if="it.person_id != null" class="tag">{{ s.personName(it.person_id) }}</span>
                <span v-if="it.kind === 'variable'" class="tag soft">{{ s.data?.items.find((x) => x.id === it.id)?.irregular ? 'unregelmäßig' : 'variabel' }}</span>
                <span v-if="it.kind === 'cash'" class="tag soft" title="abzüglich bar bezahlter Posten">Abhebungen netto</span>
                <span v-if="s.isCashAccount(it.account_id)" class="tag cash">bar</span>
                <span v-if="it.due_unknown && it.kind === 'fixed'" class="tag soft">Fälligkeit offen</span>
              </span>
              <span class="num">{{ euro(it.total) }}</span>
              <span class="num muted">{{ m ? '' : euro(it.total / 12) + '/M' }}</span>
              <span class="item-acts"><button class="btn icon item-edit" @click.stop="s.toggleHiddenItem(it.id)" aria-label="Posten ausblenden" title="in der Auswertung ausblenden"><ha-icon icon="mdi:eye-off-outline"></ha-icon></button><button class="btn icon item-edit" @click.stop="openItem(it)" aria-label="Posten bearbeiten"><ha-icon icon="mdi:pencil-outline"></ha-icon></button></span>
            </div>
            <div v-if="singlesOf(c)" class="item-row" :class="{ on: focusItem === 'single' }" :style="{ order: 2 * itemsOf(c).length }" @click="pickItem('single')">
              <span class="item-name">Einzelausgaben</span>
              <span class="num">{{ euro(singlesOf(c)) }}</span>
              <span class="num muted">{{ m ? '' : euro(singlesOf(c) / 12) + '/M' }}</span>
              <span></span>
            </div>
            <div class="cat-tx" :class="{ nested: focusItem != null }" :style="{ order: txOrder(c) }">
              <div class="cat-tx-head"><span>{{ focusPart ? 'Buchungen' : 'Alle Buchungen' }} {{ periodLabel }}<template v-if="focusPart"> · {{ focusPart.name }}</template><template v-else> <span class="muted">(Posten und Einzelausgaben – Aufschlüsselung der Summe oben)</span></template></span>
                <span class="num">{{ shownTx.length }} · {{ euro(shownSum) }}</span></div>
              <template v-for="r in shownTx.slice(0, txLimit)" :key="txKey(r)">
                <button class="cat-tx-row" :class="{ open: openTx === txKey(r) }" @click="openTx = openTx === txKey(r) ? null : txKey(r)">
                  <span class="muted">{{ dateLabel(r.date).slice(0, 6) }}</span>
                  <span class="tx-main"><span class="tx-title">{{ txTitle(r) }}</span><span class="tx-sub">{{ txSub(r) }}</span></span>
                  <span class="num strong" :class="{ income: r.amount < 0 || r.type === 'income' }">{{ euro(r.type === 'income' ? -r.amount : r.amount) }}</span>
                  <ha-icon class="row-edit" icon="mdi:pencil-outline" title="Zuordnung ändern"></ha-icon>
                </button>
                <div v-if="openTx === txKey(r)" class="cat-tx-detail muted small">
                  <div v-if="r.counterparty">Gegenpartei: {{ r.counterparty }}</div>
                  <div v-if="r.note">Verwendungszweck: {{ r.note }}</div>
                  <div>{{ dateLabel(r.date) }} · {{ s.accountName(r.account_id) }} · {{ s.personName(r.person_id) }}<template v-if="r.source === 'import'"> · aus Kontoimport</template></div>
                  <button class="btn small-btn tx-more" @click="s.openTx(r.id)"><ha-icon icon="mdi:pencil-outline"></ha-icon>Bearbeiten oder aufteilen</button>
                </div>
              </template>
              <button v-if="shownTx.length > txLimit" class="btn text" @click="txLimit += 50">weitere {{ Math.min(50, shownTx.length - txLimit) }} von {{ shownTx.length - txLimit }} anzeigen</button>
              <p v-if="!shownTx.length" class="muted small">Keine Buchungen {{ m ? 'in diesem Monat' : 'in diesem Jahr' }}<template v-if="c.items.length"> – die Werte oben stammen dann aus Plan oder Prognose</template>.</p>
            </div>
          </div>
        </template>
      </div>
      </div>
      <div v-if="!m && drillMonth != null && focusPart" class="drill">
        <header><h3>{{ focusPart.name }} · {{ MONTHS_LONG[drillMonth - 1] }} {{ a.year }}</h3>
          <span class="muted">{{ drillTx.length }} Buchungen · {{ euro(drillSum) }}</span></header>
        <template v-for="r in drillTx" :key="txKey(r)">
          <button class="cat-tx-row" :class="{ open: openTx === 'd' + txKey(r) }" @click="openTx = openTx === 'd' + txKey(r) ? null : 'd' + txKey(r)">
            <span class="muted">{{ dateLabel(r.date).slice(0, 6) }}</span>
            <span class="tx-main"><span class="tx-title">{{ txTitle(r) }}</span><span class="tx-sub">{{ txSub(r) }}</span></span>
            <span class="num strong">{{ euro(r.amount) }}</span>
            <ha-icon class="row-edit" icon="mdi:pencil-outline" title="Zuordnung ändern"></ha-icon>
          </button>
          <div v-if="openTx === 'd' + txKey(r)" class="cat-tx-detail muted small">
            <div v-if="r.counterparty">Gegenpartei: {{ r.counterparty }}</div>
            <div v-if="r.note">Verwendungszweck: {{ r.note }}</div>
            <button class="btn small-btn tx-more" @click="s.openTx(r.id)"><ha-icon icon="mdi:pencil-outline"></ha-icon>Bearbeiten oder aufteilen</button>
          </div>
        </template>
        <p v-if="!drillTx.length" class="muted small">Keine Buchung in diesem Monat. In der Auswertung steht der Plan- oder Prognosewert von {{ euro(drillPlan) }}.</p>
        <p v-else-if="Math.abs(drillPlan - drillSum) > 1" class="muted small">In der Auswertung zählen {{ euro(drillPlan) }} (verteilt, Plan oder Prognose statt reiner Buchungssumme).</p>
      </div>
      <p v-if="a.outside && a.outside.count" class="muted small outside">
        Nicht in der Auswertung (z. B. Anlagen): {{ a.outside.count }} Buchungen, {{ euro0(a.outside.expenses) }} Abgang, {{ euro0(a.outside.income) }} Zugang.</p>
    </section>

    <PersonCard :store="s" />

    <ForecastCard :store="s" />

    <section class="haf-card" v-if="a.accounts.length">
      <header class="fold" @click="openAccounts = !openAccounts">
        <h2><ha-icon :icon="openAccounts ? 'mdi:chevron-down' : 'mdi:chevron-right'"></ha-icon>Konten</h2>
        <span class="muted">Ø pro Monat im Jahr {{ a.year }}</span>
      </header>
      <div v-if="openAccounts" class="acc-list">
        <div v-for="acc in accountRows" :key="String(acc.id)" class="acc-row" :class="{ card: acc.parent_id != null }">
          <div class="acc-name">{{ acc.name }}<span v-if="acc.cards" class="muted small"> mit {{ acc.cards === 1 ? 'Karte' : acc.cards + ' Karten' }}</span></div>
          <div class="acc-parts muted">
            <span v-if="acc.income">Einnahmen {{ euro0(acc.income) }}</span>
            <span v-if="acc.transfers_in - acc.transfers_out">Umbuchungen {{ acc.transfers_in - acc.transfers_out > 0 ? '+' : '−' }}{{ euro0(Math.abs(acc.transfers_in - acc.transfers_out)) }}</span>
            <span>Ausgaben {{ euro0(acc.expenses) }}</span>
          </div>
          <div v-if="acc.parent_id != null" class="num acc-balance muted small">{{ acc.expenses ? 'im Konto enthalten' : 'keine Umsätze erfasst' }}</div>
          <div v-else class="num strong acc-balance" :class="{ negative: acc.balance < -0.5 }">
            <ha-icon v-if="acc.balance < -0.5" icon="mdi:alert-circle-outline"></ha-icon>{{ signed(acc.balance) }}
            <div class="muted small">{{ acc.balance < -0.5 ? 'fehlt je Monat' : 'bleibt je Monat' }}</div>
          </div>
        </div>
      </div>
    </section>
  </div>`,
};
