// Steuer: ungeprüfte Posten und Buchungen eines Kalenderjahres einordnen, relevante exportieren.
import { computed, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { dateLabel, displayName, downloadCsv, euro, plain } from "./format.js";

export const TaxView = {
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const year = ref(s.year);
    const review = ref(null);
    const busy = ref(false);
    const confirmRest = ref(false);

    const load = async () => {
      try {
        review.value = await s.call("tax_review", { year: year.value });
      } catch (err) {
        s.notify(err.message || "Fehler");
      }
    };
    watch(() => [year.value, s.revision], load, { immediate: true });

    const openCount = computed(() => (review.value ? review.value.items.length + review.value.transactions.length : 0));
    const decide = async (kind, ids, tax) => {
      busy.value = true;
      await s.write("set_tax", { kind, ids, tax });
      busy.value = false;
    };
    const restNo = async () => {
      const r = review.value;
      busy.value = true;
      try {
        if (r.items.length) await s.call("set_tax", { kind: "item", ids: r.items.map((i) => i.id), tax: false });
        if (r.transactions.length) await s.call("set_tax", { kind: "transaction", ids: r.transactions.map((t) => t.id), tax: false });
        s.notify("Alle übrigen als nicht relevant markiert");
      } catch (err) {
        s.notify(err.message || "Fehler");
      }
      confirmRest.value = false;
      busy.value = false;
      await s.reload();
    };
    const txTitle = (t) => t.note || t.counterparty || s.category(t.category_id)?.name || "Buchung";

    const exportCsv = async () => {
      try {
        const res = await s.call("tax_export", { year: year.value });
        if (!res.rows.length) {
          s.notify("Für dieses Jahr ist noch nichts als steuerlich relevant markiert");
          return;
        }
        const rows = [["Datum", "Art", "Bereich", "Posten", "Gegenpartei", "Notiz", "Person", "Konto", "Betrag", "Quelle"]];
        for (const r of res.rows) {
          rows.push([
            dateLabel(r.date), r.type === "income" ? "Einnahme" : "Ausgabe", s.category(r.category_id)?.name || "",
            r.item ? displayName(r.item) : "", r.counterparty, r.note, s.personName(r.person_id),
            r.account_id == null ? "" : s.accountName(r.account_id), plain(r.amount),
            r.source === "plan" ? "Planwert (keine Buchung)" : "Buchung",
          ]);
        }
        rows.push(["Summe Ausgaben", "", "", "", "", "", "", "", plain(res.expenses), ""]);
        if (res.income) rows.push(["Summe Einnahmen", "", "", "", "", "", "", "", plain(res.income), ""]);
        downloadCsv(`steuer_${year.value}.csv`, rows);
      } catch (err) {
        s.notify(err.message || "Export fehlgeschlagen");
      }
    };

    return { s, year, review, busy, openCount, decide, restNo, confirmRest, txTitle, exportCsv, euro, dateLabel, displayName };
  },
  template: `
  <div class="haf-tax">
    <section class="haf-card">
      <header>
        <div class="month-nav">
          <button class="btn icon" @click="year--" aria-label="Vorjahr"><ha-icon icon="mdi:chevron-left"></ha-icon></button>
          <h2>Steuer {{ year }}</h2>
          <button class="btn icon" @click="year++" aria-label="Folgejahr"><ha-icon icon="mdi:chevron-right"></ha-icon></button>
        </div>
        <button v-if="!s.kiosk" class="btn" @click="exportCsv"><ha-icon icon="mdi:download"></ha-icon>Relevante als CSV</button>
      </header>
      <p v-if="review" class="muted tax-sum">
        Buchungen {{ year }}: <b>{{ review.counts.relevant }}</b> relevant · {{ review.counts.not_relevant }} nicht relevant ·
        <b :class="{ warn: review.counts.open }">{{ review.counts.open }}</b> ungeprüft
      </p>
      <p class="muted small">Ein Posten entscheidet für alle seine Buchungen. Einzelne Buchungen lassen sich beim Bearbeiten abweichend kennzeichnen.
        Der Export enthält alle relevanten Buchungen; für relevante Posten ohne Buchung den Planwert im Fälligkeitsmonat.</p>
    </section>

    <section v-if="review && review.items.length" class="haf-card">
      <header><h2>Posten prüfen <span class="muted count">{{ review.items.length }}</span></h2><span class="muted">steuerlich relevant?</span></header>
      <div v-for="it in review.items" :key="'i' + it.id" class="tax-row">
        <span class="dot" :style="{ background: s.category(it.category_id)?.color || 'var(--haf-neutral)' }"></span>
        <span class="tx-main"><span class="tx-title">{{ displayName(it.name) }}<span v-if="!it.active" class="tag soft">archiviert</span></span>
          <span class="tx-sub">{{ it.type === 'income' ? 'Einnahme' : s.category(it.category_id)?.name || 'Ohne Bereich' }}<template v-if="it.person_id != null"> · {{ s.personName(it.person_id) }}</template> · {{ euro(it.total) }} im Jahr</span></span>
        <span class="yn"><button class="btn" :disabled="busy" @click="decide('item', [it.id], true)">Ja</button><button class="btn" :disabled="busy" @click="decide('item', [it.id], false)">Nein</button></span>
      </div>
    </section>

    <section v-if="review && review.transactions.length" class="haf-card">
      <header><h2>Einzelbuchungen prüfen <span class="muted count">{{ review.transactions.length }}</span></h2><span class="muted">ohne Posten</span></header>
      <div v-for="t in review.transactions" :key="'t' + t.id" class="tax-row">
        <span class="dot" :style="{ background: s.category(t.category_id)?.color || 'var(--haf-neutral)' }"></span>
        <span class="tx-main"><span class="tx-title">{{ txTitle(t) }}</span>
          <span class="tx-sub">{{ dateLabel(t.date) }} · {{ s.category(t.category_id)?.name || (t.type === 'income' ? 'Einnahme' : '–') }} · {{ euro(t.amount) }}</span></span>
        <span class="yn"><button class="btn" :disabled="busy" @click="decide('transaction', [t.id], true)">Ja</button><button class="btn" :disabled="busy" @click="decide('transaction', [t.id], false)">Nein</button></span>
      </div>
    </section>

    <section v-if="review && openCount" class="haf-card">
      <div class="row wrap">
        <span class="muted">Fertig mit den relevanten?</span><span class="spacer"></span>
        <button v-if="!confirmRest" class="btn" @click="confirmRest = true">Alle übrigen {{ openCount }}: nicht relevant</button>
        <template v-else><button class="btn text" @click="confirmRest = false">Abbrechen</button><button class="btn primary" :disabled="busy" @click="restNo">{{ openCount }} als nicht relevant markieren</button></template>
      </div>
    </section>
    <section v-else-if="review" class="haf-card"><p class="muted"><ha-icon icon="mdi:check-circle-outline"></ha-icon> Für {{ year }} ist alles eingeordnet.</p></section>
  </div>`,
};
