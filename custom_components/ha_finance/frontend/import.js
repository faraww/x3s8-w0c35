// Kontoauszug importieren: Datei einlesen, Zuordnung prüfen und freigeben, dann übernehmen.
import { computed, reactive, ref } from "./vendor/vue.esm-browser.prod.js";
import { decode, detect, parseCsv, preambleIbans, toBookings } from "./csv.js";
import { dateLabel, displayName, euro, monthLabel } from "./format.js";

const COLUMN_LABELS = {
  date: "Datum", amount: "Betrag", debit: "Soll", credit: "Haben",
  counterparty: "Gegenpartei", iban: "IBAN Gegenpartei", note: "Verwendungszweck",
};

const STATUS = {
  new: { label: "neu", cls: "" },
  similar: { label: "schon erfasst?", cls: "warn" },
  duplicate: { label: "schon importiert", cls: "muted" },
};

export const ImportView = {
  props: { store: { type: Object, required: true } },
  emits: ["close"],
  setup(props, { emit }) {
    const s = props.store;
    const step = ref("file"); // file | review | done
    const file = reactive({ name: "", rows: [], det: null, accountId: null, error: "" });
    const parsed = computed(() => (file.det ? toBookings(file.rows, file.det) : { bookings: [], dropped: 0 }));
    const range = computed(() => {
      const d = parsed.value.bookings.map((b) => b.date).sort();
      return d.length ? `${dateLabel(d[0])} – ${dateLabel(d[d.length - 1])}` : "";
    });
    const lines = ref([]);
    const filter = ref("open");
    const busy = ref(false);
    const result = ref(null);
    const bulkCat = ref(null);

    const pick = async (ev) => {
      const f = ev.target.files[0];
      Object.assign(file, { name: "", rows: [], det: null, error: "" });
      if (!f) return;
      if (/\.xlsx?$/i.test(f.name)) {
        file.error = "Excel-Dateien bitte in der Bank als CSV exportieren (oder in Excel „Speichern unter → CSV“).";
        return;
      }
      const { rows } = parseCsv(decode(await f.arrayBuffer()));
      const det = detect(rows);
      if (!det) {
        file.error = "Keine Kopfzeile mit Datum und Betrag gefunden. Ist das ein Umsatz-Export als CSV?";
        return;
      }
      Object.assign(file, { name: f.name, rows, det });
      // Konto aus dem Vorspann oder der Datei erraten
      const found = preambleIbans(rows, det.headerRow, det.columns.own);
      const acc = (s.data?.accounts || []).find((a) => a.iban && found.some((x) => x.startsWith(a.iban)));
      if (acc) file.accountId = acc.id;
    };

    const items = computed(() => (s.data?.items || []).filter((i) => i.active && i.type !== "transfer"));
    const itemsByCat = computed(() => {
      const groups = [];
      for (const c of s.data?.categories || []) {
        const list = items.value.filter((i) => i.type === "expense" && i.category_id === c.id);
        if (list.length) groups.push({ id: c.id, name: c.name, items: list });
      }
      return groups;
    });
    const incomeItems = computed(() => items.value.filter((i) => i.type === "income"));

    const choiceOf = (sg) => (sg.action === "skip" ? "skip" : sg.item_id ? `i:${sg.item_id}` : sg.category_id ? `c:${sg.category_id}` : "");

    const check = async () => {
      if (!file.accountId) return;
      busy.value = true;
      try {
        const rows = parsed.value.bookings.map((b) => ({ ...b, account_id: file.accountId }));
        const res = await s.call("import_transactions", { rows });
        lines.value = res.rows.map((r, i) => {
          const sg = r.suggestion || {};
          const b = rows[i];
          return reactive({
            ...b, status: r.status, existing: r.existing, suggestion: sg,
            choice: r.status === "similar" ? "link" : choiceOf(sg),
            initial: choiceOf(sg), tax: sg.tax ?? null, person_id: sg.person_id ?? null,
            remember: false,
          });
        });
        const fresh = lines.value.filter((l) => l.status !== "duplicate");
        filter.value = fresh.some((l) => needsChoice(l) || l.status === "similar") ? "open" : fresh.length ? "all" : "duplicate";
        step.value = "review";
      } catch (err) {
        s.notify(err.message || "Prüfung fehlgeschlagen");
      } finally {
        busy.value = false;
      }
    };

    const needsChoice = (l) => l.status !== "duplicate" && l.type === "expense" && !l.choice;
    const counts = computed(() => {
      const c = { total: lines.value.length, open: 0, duplicate: 0, similar: 0, skip: 0, import: 0, transfer: 0 };
      for (const l of lines.value) {
        if (l.status === "duplicate") c.duplicate++;
        else if (l.choice === "skip") c.skip++;
        else if (needsChoice(l)) c.open++;
        else c.import++;
        if (l.status === "similar") c.similar++;
        if (l.suggestion.source === "transfer" && l.status !== "duplicate") c.transfer++;
      }
      return c;
    });
    const shown = computed(() => {
      if (filter.value === "open") return lines.value.filter((l) => needsChoice(l) || l.status === "similar");
      if (filter.value === "duplicate") return lines.value.filter((l) => l.status === "duplicate");
      return lines.value.filter((l) => l.status !== "duplicate");
    });

    const onChoice = (l) => {
      // geänderte Zuordnung mit Gegenpartei: als Regel vormerken
      l.remember = !!l.counterparty && l.choice !== l.initial && l.choice !== "link" && l.choice !== "" && l.suggestion.source !== "transfer";
      const item = l.choice.startsWith("i:") ? items.value.find((i) => i.id === Number(l.choice.slice(2))) : null;
      if (item) l.person_id = item.person_id;
    };
    const applyBulk = () => {
      if (bulkCat.value == null) return;
      for (const l of lines.value) {
        if (needsChoice(l)) {
          l.choice = `c:${bulkCat.value}`;
          l.remember = false;
        }
      }
      bulkCat.value = null;
    };
    const adoptPlan = (l) =>
      s.write(
        "set_amount",
        { item_id: l.suggestion.item_id, valid_from: l.date.slice(0, 7), amount: l.amount, mode: "from" },
        `Neuer Betrag ${euro(l.amount)} ab ${monthLabel(l.date.slice(0, 7))}`
      ).then(() => (l.suggestion.plan_amount = null));

    const label = (l) => l.counterparty || l.note || "–";
    const itemName = (id) => displayName(s.data?.items.find((i) => i.id === id)?.name || "");

    const run = async () => {
      busy.value = true;
      const rows = lines.value.map((l) => {
        const base = {
          date: l.date, amount: l.amount, type: l.type, account_id: l.account_id, counterparty: l.counterparty,
          counterparty_iban: l.counterparty_iban, note: l.note, tax: l.tax, person_id: l.person_id,
        };
        if (l.choice === "skip") return { ...base, action: "skip", remember: l.remember };
        if (l.choice === "link") return { ...base, action: "link", link_id: l.existing?.id };
        const [kind, id] = (l.choice || ":").split(":");
        return {
          ...base, item_id: kind === "i" ? Number(id) : null, category_id: kind === "c" ? Number(id) : null,
          remember: l.remember, force: l.status === "similar", // bewusst als neue Buchung
        };
      });
      try {
        result.value = await s.call("import_transactions", { rows, dry_run: false, account_id: file.accountId, file_name: file.name });
        step.value = "done";
        await s.reload();
      } catch (err) {
        s.notify(err.message || "Import fehlgeschlagen");
      } finally {
        busy.value = false;
      }
    };

    return {
      s, step, file, parsed, range, pick, check, lines, shown, filter, counts, busy, result, run, onChoice,
      itemsByCat, incomeItems, displayName, needsChoice, bulkCat, applyBulk, adoptPlan, label, itemName, STATUS,
      COLUMN_LABELS, euro, dateLabel, emit,
    };
  },
  template: `
  <div class="haf-dialog-bg" @click.self="emit('close')">
    <div class="haf-dialog import" role="dialog" aria-modal="true">
      <header>
        <h2>Kontoauszug importieren</h2>
        <button class="btn icon" @click="emit('close')" aria-label="Schließen"><ha-icon icon="mdi:close"></ha-icon></button>
      </header>

      <template v-if="step === 'file'">
        <p class="muted small">CSV-Export der Umsätze aus dem Online-Banking. Jede Buchung wird gegen alles Erfasste geprüft;
          nichts wird übernommen, bevor du die Zuordnung freigibst.</p>
        <div class="haf-form">
          <label class="wide">Datei<input type="file" accept=".csv,.txt,text/csv" @change="pick" /></label>
          <label>Konto
            <select v-model="file.accountId">
              <option :value="null">– wählen –</option>
              <option v-for="a in s.data.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </label>
        </div>
        <div v-if="file.error" class="error">{{ file.error }}</div>
        <template v-if="file.det">
          <p><b>{{ parsed.bookings.length }}</b> Buchungen · {{ range }}<span v-if="parsed.dropped" class="muted"> · {{ parsed.dropped }} Zeilen ohne Datum/Betrag übersprungen</span></p>
          <details class="cols">
            <summary class="muted small">Erkannte Spalten prüfen</summary>
            <div class="haf-form">
              <label v-for="(lbl, key) in COLUMN_LABELS" :key="key">{{ lbl }}
                <select v-model.number="file.det.columns[key]">
                  <option :value="-1">–</option>
                  <option v-for="(h, i) in file.det.header" :key="i" :value="i">{{ h || ('Spalte ' + (i + 1)) }}</option>
                </select>
              </label>
            </div>
          </details>
          <table class="haf-table sample">
            <tbody><tr v-for="(b, i) in parsed.bookings.slice(0, 4)" :key="i">
              <td>{{ dateLabel(b.date) }}</td><td class="ellipsis">{{ b.counterparty || b.note }}</td>
              <td class="num" :class="{ income: b.type === 'income' }">{{ b.type === 'income' ? '+' : '−' }}{{ euro(b.amount) }}</td>
            </tr></tbody>
          </table>
        </template>
        <div class="row">
          <span class="spacer"></span>
          <button class="btn primary" :disabled="!file.det || !file.accountId || !parsed.bookings.length || busy" @click="check">Prüfen</button>
        </div>
      </template>

      <template v-else-if="step === 'review'">
        <div class="imp-sum">
          <span><b>{{ counts.import }}</b> übernehmen</span>
          <span :class="{ warn: counts.open }"><b>{{ counts.open }}</b> ohne Zuordnung</span>
          <span><b>{{ counts.skip }}</b> überspringen<template v-if="counts.transfer"> (davon {{ counts.transfer }} Umbuchungen)</template></span>
          <span class="muted">{{ counts.duplicate }} schon importiert</span>
        </div>
        <div class="row wrap imp-tools">
          <div class="seg small">
            <button :class="{ on: filter === 'open' }" @click="filter = 'open'">Zu prüfen</button>
            <button :class="{ on: filter === 'all' }" @click="filter = 'all'">Alle</button>
            <button :class="{ on: filter === 'duplicate' }" @click="filter = 'duplicate'">Schon importiert</button>
          </div>
          <span class="spacer"></span>
          <template v-if="counts.open">
            <select v-model="bulkCat" aria-label="Bereich für alle offenen">
              <option :value="null">Alle offenen als Einzelausgabe in …</option>
              <option v-for="c in s.data.categories" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <button class="btn" :disabled="bulkCat == null" @click="applyBulk">Setzen</button>
          </template>
        </div>

        <div class="imp-list">
          <div v-for="(l, i) in shown" :key="i" class="imp-row" :class="{ open: needsChoice(l), dup: l.status === 'duplicate' }">
            <div class="imp-head">
              <span class="tx-main"><span class="tx-title">{{ label(l) }}</span>
                <span class="tx-sub">{{ dateLabel(l.date) }}<template v-if="l.counterparty && l.note"> · {{ l.note }}</template></span></span>
              <span class="num strong" :class="{ income: l.type === 'income' }">{{ l.type === 'income' ? '+' : '−' }}{{ euro(l.amount) }}</span>
            </div>
            <div v-if="l.status === 'duplicate'" class="imp-note muted small">
              schon vorhanden<template v-if="l.existing && l.existing.id"> ({{ dateLabel(l.existing.date) }}<template v-if="l.existing.item_name">, {{ l.existing.item_name }}</template><template v-if="l.existing.item_archived">, Posten archiviert</template>)</template><template v-else-if="l.existing && l.existing.state === 'deleted'"> (früher importiert und gelöscht)</template><template v-else-if="l.existing && l.existing.state === 'skipped'"> (früher übersprungen)</template>
            </div>
            <div v-else class="imp-choice">
              <select v-model="l.choice" @change="onChoice(l)" :aria-label="'Zuordnung ' + label(l)">
                <template v-if="l.status === 'similar'">
                  <option value="link">schon erfasst am {{ dateLabel(l.existing.date) }} ({{ l.existing.note || l.existing.item_name || euro(l.existing.amount) }}) – verknüpfen</option>
                </template>
                <option v-if="l.type === 'expense'" value="">{{ l.status === 'similar' ? '– oder als neue Buchung zuordnen –' : '– zuordnen –' }}</option>
                <option v-else value="">Einnahme ohne Posten</option>
                <option value="skip">überspringen</option>
                <template v-if="l.type === 'expense'">
                  <optgroup v-for="g in itemsByCat" :key="'g' + g.id" :label="g.name">
                    <option v-for="it in g.items" :key="it.id" :value="'i:' + it.id">{{ displayName(it.name) }}{{ it.person_id != null ? ' · ' + s.personName(it.person_id) : '' }}</option>
                  </optgroup>
                  <optgroup label="Einzelausgabe im Bereich">
                    <option v-for="c in s.data.categories" :key="'c' + c.id" :value="'c:' + c.id">{{ c.name }}</option>
                  </optgroup>
                </template>
                <template v-else>
                  <optgroup label="Einnahmen-Posten">
                    <option v-for="it in incomeItems" :key="it.id" :value="'i:' + it.id">{{ it.name }}</option>
                  </optgroup>
                  <optgroup label="Gutschrift im Bereich (Erstattung, Rückgabe – mindert Ausgaben)">
                    <option v-for="c in s.data.categories" :key="'g' + c.id" :value="'c:' + c.id">{{ c.name }}</option>
                  </optgroup>
                </template>
              </select>
              <label class="check small" title="steuerlich relevant"><input type="checkbox" :checked="l.tax === 1" @change="l.tax = $event.target.checked ? 1 : null" />Steuer</label>
              <label v-if="l.counterparty && l.choice && l.choice !== 'link' && l.choice !== 'new'" class="check small" title="Künftig automatisch so zuordnen"><input type="checkbox" v-model="l.remember" />Regel</label>
            </div>
            <div v-if="l.suggestion.reason && l.status !== 'duplicate'" class="imp-note muted small">Vorschlag: {{ l.suggestion.reason }}</div>
            <div v-if="l.suggestion.plan_amount && l.choice === 'i:' + l.suggestion.item_id" class="imp-note small warn">
              Plan {{ euro(l.suggestion.plan_amount) }}, gebucht {{ euro(l.amount) }}
              <button class="btn text small-btn" @click="adoptPlan(l)">Betrag ab {{ dateLabel(l.date).slice(3) }} übernehmen</button>
            </div>
          </div>
          <p v-if="!shown.length" class="muted">Nichts mehr zu prüfen.</p>
        </div>

        <div class="row imp-foot">
          <button class="btn text" @click="step = 'file'">Zurück</button>
          <span class="spacer"></span>
          <span v-if="counts.open" class="muted small">Erst alle Ausgaben zuordnen oder überspringen</span>
          <button class="btn primary" :disabled="busy || counts.open > 0 || !counts.import && !counts.skip" @click="run">{{ counts.import }} übernehmen</button>
        </div>
      </template>

      <template v-else>
        <p><ha-icon icon="mdi:check-circle-outline" class="ok"></ha-icon>
          {{ result.counts.imported }} übernommen<template v-if="result.counts.linked">, {{ result.counts.linked }} mit vorhandenen verknüpft</template><template v-if="result.counts.skipped">, {{ result.counts.skipped }} übersprungen</template><template v-if="result.counts.duplicate">, {{ result.counts.duplicate }} waren schon da</template>.</p>
        <div class="row"><span class="spacer"></span><button class="btn" @click="step = 'file'; file.det = null">Weitere Datei</button><button class="btn primary" @click="emit('close')">Fertig</button></div>
      </template>
    </div>
  </div>`,
};
