// Tabelle Bereiche × Monate mit Summen und CSV-Export.
import { computed, ref } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS, downloadCsv, plain } from "./format.js";

const int = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 });
const euro0 = (cents) => int.format(Math.round((cents || 0) / 100));

export const YearTable = {
  props: { store: { type: Object, required: true }, embedded: { type: Boolean, default: false } },
  setup(props) {
    const s = props.store;
    const open = ref(new Set());
    const a = computed(() => s.analysis);
    const cats = computed(() => (a.value?.categories || []).filter((c) => c.total || c.items.length));

    const toggle = (id) => {
      const next = new Set(open.value);
      next.has(id) ? next.delete(id) : next.add(id);
      open.value = next;
    };
    const expandAll = () => {
      open.value = open.value.size ? new Set() : new Set(cats.value.map((c) => c.id));
    };
    const cell = (v) => (Math.abs(v) < 0.5 ? "" : euro0(v));

    const exportCsv = () => {
      const rows = [["Bereich", "Posten", "Person", ...MONTHS, "Summe"]];
      for (const c of cats.value) {
        for (const it of c.items) {
          rows.push([c.name, it.name, s.personName(it.person_id), ...it.months.map(plain), plain(it.total)]);
        }
        if (c.singles.count) {
          rows.push([c.name, "Einzelausgaben", "", ...c.singles.months.map(plain), plain(c.singles.total)]);
        }
      }
      rows.push(["Summe", "", "", ...a.value.totals.months.map(plain), plain(a.value.totals.expenses_year)]);
      const mode = s.mode === "spread" ? "umgelegt" : "faelligkeit";
      downloadCsv(`ausgaben_${a.value.year}_${mode}.csv`, rows);
    };

    return { s, a, cats, open, toggle, expandAll, cell, exportCsv, MONTHS, euro0 };
  },
  template: `
  <section v-if="a" :class="embedded ? 'haf-embedded' : 'haf-card'">
    <header>
      <h2>Jahrestabelle {{ a.year }} <span class="muted small">in €</span></h2>
      <div class="actions">
        <button class="btn text" @click="expandAll">{{ open.size ? 'Alle zuklappen' : 'Alle aufklappen' }}</button>
        <button v-if="!s.kiosk" class="btn" @click="exportCsv"><ha-icon icon="mdi:download"></ha-icon>CSV</button>
      </div>
    </header>
    <div class="haf-scroll">
      <table class="haf-table year">
        <thead>
          <tr><th class="sticky">Bereich</th><th v-for="(m, i) in MONTHS" :key="m" :class="{ future: i >= a.elapsed_months }">{{ m }}</th><th>Summe</th><th>Ø</th></tr>
        </thead>
        <tbody>
          <template v-for="c in cats" :key="c.id">
            <tr class="cat" @click="toggle(c.id)">
              <td class="sticky"><span class="caret">{{ open.has(c.id) ? '▾' : '▸' }}</span><span class="dot" :style="{ background: c.color || 'var(--haf-neutral)' }"></span>{{ c.name }}</td>
              <td v-for="(v, i) in c.months" :key="i" class="num" :class="{ future: i >= a.elapsed_months }">{{ cell(v) }}</td>
              <td class="num strong">{{ euro0(c.total) }}</td>
              <td class="num muted">{{ euro0(c.total / 12) }}</td>
            </tr>
            <template v-if="open.has(c.id)">
              <tr v-for="it in c.items" :key="'i' + it.id" class="sub">
                <td class="sticky">{{ it.name }} <span class="tag">{{ s.personName(it.person_id) }}</span></td>
                <td v-for="(v, i) in it.months" :key="i" class="num" :class="{ future: i >= a.elapsed_months, override: it.sources[i] === 'override' || it.sources[i] === 'actual', forecast: it.sources[i] === 'forecast' }">{{ it.sources[i] === 'covered' ? '·' : cell(v) }}</td>
                <td class="num">{{ euro0(it.total) }}</td>
                <td class="num muted">{{ euro0(it.total / 12) }}</td>
              </tr>
              <tr v-if="c.singles.count" class="sub">
                <td class="sticky">Einzelausgaben</td>
                <td v-for="(v, i) in c.singles.months" :key="i" class="num">{{ cell(v) }}</td>
                <td class="num">{{ euro0(c.singles.total) }}</td>
                <td class="num muted">{{ euro0(c.singles.total / 12) }}</td>
              </tr>
            </template>
          </template>
        </tbody>
        <tfoot>
          <tr>
            <td class="sticky">Summe</td>
            <td v-for="(v, i) in a.totals.months" :key="i" class="num" :class="{ future: i >= a.elapsed_months }">{{ euro0(v) }}</td>
            <td class="num strong">{{ euro0(a.totals.expenses_year) }}</td>
            <td class="num">{{ euro0(a.totals.avg_month) }}</td>
          </tr>
        </tfoot>
      </table>
    </div>
    <p class="muted small">Kursiv: kommende Monate. Hervorgehoben: Istwert aus erfassten Ausgaben oder abweichender Monatswert. Unterstrichen: Prognose. „·“: Zeitraum schon durch eine Abbuchung bezahlt.</p>
  </section>`,
};
