// Kontoauszug importieren: CSV-Datei, PDF (auch aus Paperless) oder Bildschirmfotos (Texterkennung auf dem Gerät) einlesen,
// Zuordnung prüfen und freigeben, dann übernehmen.
import { computed, onMounted, reactive, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { decode, detect, parseCsv, preambleIbans, toBookings } from "./csv.js";
import { dateLabel, displayName, euro, monthLabel, parseEuro, todayIso } from "./format.js";
import { AmazonImport } from "./amazon.js";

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
  components: { AmazonImport },
  props: { store: { type: Object, required: true } },
  emits: ["close"],
  setup(props, { emit }) {
    const s = props.store;
    const step = ref("file"); // file | review | done
    const source = ref("csv"); // csv | pdf | paperless | photo | amazon (pdf, paperless und photo teilen die Liste der gelesenen Zeilen)
    const photo = reactive({ busy: false, status: "", part: 0, shots: [], lines: [], error: "", supported: true, doc: null });
    const paperless = reactive({ available: false, tag: "", docs: null, error: "", loading: false });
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
    const summary = ref([]);
    const summaryFilter = ref("all");
    // Ergebnisliste: Zuordnung in Worten
    const assignment = (l) => {
      if (l.result === "duplicate" || l.status === "duplicate") return "war schon erfasst";
      if (l.result === "skipped") return "übersprungen";
      if (l.result === "linked") return "mit vorhandener Buchung verknüpft";
      if (l.result === "held") return "nicht übernommen (ähnliche Buchung vorhanden)";
      const [kind, id] = (l.choice || ":").split(":");
      if (kind === "t") return `Umbuchung: ${s.data?.items.find((i) => i.id === Number(id))?.name || ""}`;
      if (kind === "i") return itemName(Number(id));
      if (kind === "c") return `${l.type === "income" ? "Gutschrift" : "Einzelausgabe"} · ${s.data?.categories.find((c) => c.id === Number(id))?.name || ""}`;
      return l.type === "income" ? "Einnahme ohne Posten" : "ohne Zuordnung";
    };
    const summaryShown = computed(() => summary.value.filter((l) =>
      summaryFilter.value === "all" ? true : summaryFilter.value === "new" ? l.result === "imported" || l.result === "transfer" : !["imported", "transfer"].includes(l.result)));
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

    const pickPhotos = async (ev) => {
      const files = [...(ev.target.files || [])];
      ev.target.value = "";
      if (files.length) await readFiles(files);
    };
    const readFiles = async (files) => {
      const pdf = files.filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
      const images = files.filter((f) => !pdf.includes(f));
      Object.assign(photo, { busy: true, status: pdf.length ? "PDF wird geöffnet …" : "Texterkennung wird geladen …", part: 0, error: "" });
      try {
        const { readScreenshots, readPdfs, ocrSupported } = await import("./ocr.js");
        if (images.length && !ocrSupported()) {
          photo.supported = false;
          throw new Error("Dieses Gerät kann die Texterkennung nicht ausführen (Browser zu alt).");
        }
        const opts = { today: todayIso(), progress: (text, part) => Object.assign(photo, { status: text, part }) };
        const res = { bookings: [], shots: [] };
        for (const [list, read] of [[pdf, readPdfs], [images, readScreenshots]]) {
          if (!list.length) continue;
          const r = await read(list, opts);
          res.bookings.push(...r.bookings);
          res.shots.push(...r.shots.map((x) => ({ ...x, pdf: read === readPdfs })));
        }
        const failed = res.shots.filter((x) => x.error).map((x) => `${x.name}: ${x.error}`);
        const off = res.shots.filter((x) => x.check && !x.check.ok).map((x) => x.name);
        photo.shots = [...photo.shots, ...res.shots];
        // neue Fotos zu den schon gelesenen: gleiche Buchungen nicht doppelt
        const { mergeShots } = await import("./ocr-parse.js");
        const merged = mergeShots([photo.lines.map(plainLine), res.bookings]);
        photo.lines = merged.map(editLine);
        const errors = [...failed];
        if (off.length) errors.push(`${off.join(", ")}: Summe der Buchungen passt nicht zum Kontostand, bitte alle Zeilen prüfen.`);
        if (!res.bookings.length && !failed.length) errors.push(pdf.length ? "Im PDF wurden keine Umsätze erkannt." : "Auf den Bildern wurden keine Umsätze erkannt.");
        photo.error = errors.join(" ");
      } catch (err) {
        photo.error = err?.message || String(err);
      } finally {
        photo.busy = false;
      }
    };
    const editLine = (b) => reactive({
      date: b.date || "", counterparty: b.counterparty || "", note: b.note || "", type: b.type,
      amountText: b.amount ? (b.amount / 100).toFixed(2).replace(".", ",") : "", sure: b.sure !== false, pending: !!b.pending,
    });
    const plainLine = (l) => ({
      date: l.date || null, amount: parseEuro(l.amountText) || 0, type: l.type, counterparty: l.counterparty,
      note: l.note, sure: l.sure, pending: l.pending,
    });
    const photoOk = (l) => /^\d{4}-\d{2}-\d{2}$/.test(l.date) && (parseEuro(l.amountText) || 0) > 0;
    const photoBookings = computed(() => photo.lines.filter(photoOk).map((l) => ({
      date: l.date, amount: Math.abs(parseEuro(l.amountText)), type: l.type,
      counterparty: l.counterparty.trim().slice(0, 200), counterparty_iban: "", note: l.note.trim().slice(0, 300), origin: "ocr",
    })));
    const removeLine = (i) => photo.lines.splice(i, 1);
    const clearPhotos = () => Object.assign(photo, { shots: [], lines: [], error: "", doc: null });

    // Paperless: ein markierter Kontoauszug nach dem anderen, damit jede Buchung ihr Dokument kennt
    onMounted(async () => {
      try {
        const info = await s.call("paperless_info");
        Object.assign(paperless, { available: info.available, tag: info.tag });
      } catch (_e) { /* ohne Paperless: Quelle bleibt ausgeblendet */ }
    });
    const loadDocs = async () => {
      Object.assign(paperless, { loading: true, error: "" });
      try {
        paperless.docs = await s.call("paperless_documents");
      } catch (err) {
        paperless.docs = null;
        paperless.error = err?.message || String(err);
      } finally {
        paperless.loading = false;
      }
    };
    const pickDoc = async (doc) => {
      clearPhotos();
      Object.assign(photo, { busy: true, status: "PDF wird aus Paperless geladen …", part: 0 });
      try {
        const res = await s.call("paperless_file", { id: doc.id });
        const bytes = Uint8Array.from(atob(res.content), (c) => c.charCodeAt(0));
        photo.doc = { id: res.id, title: res.title };
        await readFiles([new File([bytes], res.title.replace(/(\.pdf)?$/i, ".pdf"), { type: "application/pdf" })]);
      } catch (err) {
        photo.error = err?.message || String(err);
      } finally {
        photo.busy = false;
      }
    };
    watch(source, (now) => {
      if (now === "paperless" || photo.doc) clearPhotos();
      if (now === "paperless") loadDocs();
    });
    const bookings = computed(() => (["pdf", "photo", "paperless"].includes(source.value) ? photoBookings.value : parsed.value.bookings));
    const shotWord = computed(() => {
      const n = photo.shots.length;
      const pdfs = photo.shots.filter((x) => x.pdf).length;
      if (pdfs === n) return n === 1 ? "PDF" : "PDFs";
      if (!pdfs) return n === 1 ? "Bild" : "Bildern";
      return "Dateien";
    });

    const items = computed(() => (s.data?.items || []).filter((i) => i.active && i.type !== "transfer"));
    // Umbuchungs-Posten, die das gewählte Konto betreffen (Ist-Wert statt Plan im Monat)
    const transferItems = computed(() => (s.data?.items || []).filter((i) =>
      i.active && i.type === "transfer" && (i.account_id === file.accountId || i.target_account_id === file.accountId)));
    const accountName = (id) => s.data?.accounts.find((a) => a.id === id)?.name || "?";
    const transferLabel = (it) => `${it.name} (${accountName(it.account_id)} → ${accountName(it.target_account_id)})`;
    const itemsByCat = computed(() => {
      const groups = [];
      for (const c of s.data?.categories || []) {
        const list = items.value.filter((i) => i.type === "expense" && i.category_id === c.id);
        if (list.length) groups.push({ id: c.id, name: c.name, items: list });
      }
      return groups;
    });
    const incomeItems = computed(() => items.value.filter((i) => i.type === "income"));

    const choiceOf = (sg) => (sg.action === "skip" ? "skip" : sg.action === "transfer" && sg.item_id ? `t:${sg.item_id}`
      : sg.item_id ? `i:${sg.item_id}` : sg.category_id ? `c:${sg.category_id}` : "");

    const check = async () => {
      if (!file.accountId) return;
      busy.value = true;
      try {
        const rows = bookings.value.map((b) => ({ ...b, account_id: file.accountId }));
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
        filter.value = fresh.some((l) => needsChoice(l) || l.status === "similar" || unsure(l)) ? "open" : fresh.length ? "all" : "duplicate";
        step.value = "review";
      } catch (err) {
        s.notify(err.message || "Prüfung fehlgeschlagen");
      } finally {
        busy.value = false;
      }
    };

    const needsChoice = (l) => l.status !== "duplicate" && l.type === "expense" && !l.choice;
    // Vorschlag mit geringer Sicherheit, noch nicht bestätigt: unter „Zu prüfen“ zeigen (hält den Import nicht auf)
    const unsure = (l) => l.status !== "duplicate" && !!l.choice && l.choice === l.initial && !l.ruleFrom
      && l.suggestion.source && l.suggestion.source !== "transfer" && (l.suggestion.confidence ?? 1) < 0.6;
    const counts = computed(() => {
      const c = { total: lines.value.length, open: 0, duplicate: 0, similar: 0, skip: 0, import: 0, transfer: 0, booked: 0 };
      for (const l of lines.value) {
        if (l.status === "duplicate") c.duplicate++;
        else if (l.choice === "skip") c.skip++;
        else if (needsChoice(l)) c.open++;
        else {
          c.import++;
          if (l.choice.startsWith("t:")) c.booked++;
        }
        if (l.status === "similar") c.similar++;
        if (l.suggestion.source === "transfer" && l.status !== "duplicate") c.transfer++;
      }
      return c;
    });
    const shown = computed(() => {
      if (filter.value === "open") return lines.value.filter((l) => needsChoice(l) || l.status === "similar" || unsure(l));
      if (filter.value === "duplicate") return lines.value.filter((l) => l.status === "duplicate");
      return lines.value.filter((l) => l.status !== "duplicate");
    });

    // Vergleichsform der Gegenpartei (wie die Regeln im Server: ohne Ziffern, Satzzeichen, Rechtsform)
    const partyKey = (text) => String(text || "").toLowerCase()
      .replace(/\b(gmbh|ag|kg|se|ug|ohg|e\.?\s?v|s\.?\s?a\.?\s?r\.?\s?l|ltd|inc|co)\b\.?/g, " ")
      .replace(/[^a-zäöüß]+/g, " ").trim();
    const sameParty = (a, b) => {
      // Händler statt Gegenpartei (PayPal, Kartenart und Filialnummer abgezogen)
      const x = partyKey(a.suggestion?.merchant || a.counterparty);
      const y = partyKey(b.suggestion?.merchant || b.counterparty);
      return x.length >= 3 && y.length >= 3 && (x === y || x.startsWith(y + " ") || y.startsWith(x + " "));
    };
    const onChoice = (l) => {
      // geänderte Zuordnung mit Gegenpartei: als Regel vormerken
      l.remember = !!l.counterparty && l.choice !== l.initial && l.choice !== "link" && l.choice !== "" && l.suggestion.source !== "transfer";
      const item = l.choice.startsWith("i:") ? items.value.find((i) => i.id === Number(l.choice.slice(2))) : null;
      if (item) l.person_id = item.person_id;
      if (l.remember) spreadRule(l);
    };
    // Regel sofort auf gleiche Gegenparteien derselben Liste anwenden (nur offene und unveränderte Vorschläge)
    const spreadRule = (l) => {
      if (!l.counterparty || !l.choice || l.choice === "link") return;
      let n = 0;
      for (const o of lines.value) {
        if (o === l || o.status === "duplicate" || o.status === "similar" || o.type !== l.type) continue;
        if (o.choice !== o.initial && o.choice !== "") continue; // von Hand gewählt: bleibt
        if (!sameParty(o, l)) continue;
        o.choice = l.choice;
        o.person_id = l.person_id;
        o.ruleFrom = label(l);
        n++;
      }
      if (n) s.notify(`Regel auch für ${n} weitere ${n === 1 ? "Buchung" : "Buchungen"} in dieser Liste übernommen`);
    };
    const onRemember = (l) => { if (l.remember) spreadRule(l); };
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
    // erkannter Händler, wenn er sich von der Gegenpartei unterscheidet (z. B. „Spotify“ statt „PAYPAL *SPOTIFY“)
    const merchantOf = (l) => {
      const m = l.suggestion?.merchant;
      return m && partyKey(m) !== partyKey(l.counterparty) ? m : "";
    };
    const itemName = (id) => displayName(s.data?.items.find((i) => i.id === id)?.name || "");

    // Schlagwort in Paperless umstellen; der Import selbst ist da schon gespeichert
    const docNote = ref("");
    const finishDoc = async () => {
      const missing = photo.lines.length - bookings.value.length;
      if (missing) {
        docNote.value = `${missing} ${missing === 1 ? "Zeile war" : "Zeilen waren"} ohne Datum oder Betrag. Der Auszug bleibt in Paperless zum Import markiert.`;
        return;
      }
      try {
        await s.call("paperless_done", { id: photo.doc.id });
        docNote.value = "In Paperless als „In Finanzen“ markiert.";
      } catch (err) {
        docNote.value = `Das Schlagwort in Paperless ließ sich nicht umstellen: ${err?.message || err}`;
      }
    };
    const again = () => {
      step.value = "file";
      file.det = null;
      clearPhotos();
      if (source.value === "paperless") loadDocs();
    };

    const run = async () => {
      busy.value = true;
      const rows = lines.value.map((l) => {
        const base = {
          date: l.date, amount: l.amount, type: l.type, account_id: l.account_id, counterparty: l.counterparty,
          counterparty_iban: l.counterparty_iban, note: l.note, tax: l.tax, person_id: l.person_id,
          ...(l.origin ? { origin: l.origin } : {}),
          ...(l.remember && l.suggestion.rule_pattern ? { rule_pattern: l.suggestion.rule_pattern } : {}),
        };
        if (l.choice === "skip") return { ...base, action: "skip", remember: l.remember };
        if (l.choice === "link") return { ...base, action: "link", link_id: l.existing?.id };
        const [kind, id] = (l.choice || ":").split(":");
        if (kind === "t") return { ...base, action: "transfer", item_id: Number(id), remember: l.remember };
        return {
          ...base, item_id: kind === "i" ? Number(id) : null, category_id: kind === "c" ? Number(id) : null,
          remember: l.remember, force: l.status === "similar", // bewusst als neue Buchung
        };
      });
      try {
        const name = source.value !== "csv" ? (photo.shots.length === 1 ? photo.shots[0].name : `${photo.shots.some((x) => x.pdf) ? "PDF/Fotos" : "Bildschirmfotos"} (${photo.shots.length})`) : file.name;
        result.value = await s.call("import_transactions", { rows, dry_run: false, account_id: file.accountId, file_name: name,
          ...(photo.doc ? { document_id: photo.doc.id, document_title: photo.doc.title } : {}) });
        summary.value = lines.value.map((l, i) => ({ ...l, result: result.value.rows[i]?.result || (l.status === "duplicate" ? "duplicate" : "") }));
        step.value = "done";
        if (photo.doc) await finishDoc();
        await s.reload();
      } catch (err) {
        s.notify(err.message || "Import fehlgeschlagen");
      } finally {
        busy.value = false;
      }
    };

    return {
      s, step, file, parsed, range, pick, check, lines, shown, filter, counts, busy, result, run, onChoice, onRemember,
      itemsByCat, incomeItems, displayName, needsChoice, unsure, merchantOf, bulkCat, applyBulk, adoptPlan, label, itemName, STATUS,
      COLUMN_LABELS, euro, dateLabel, emit, source, photo, pickPhotos, removeLine, clearPhotos, photoOk, bookings, shotWord,
      paperless, loadDocs, pickDoc, docNote, again, transferItems, transferLabel, summary, summaryShown, summaryFilter, assignment, parseEuro,
    };
  },
  template: `
  <div class="haf-dialog-bg" @click.self="emit('close')">
    <div class="haf-dialog import" role="dialog" aria-modal="true">
      <header>
        <h2>{{ source === 'amazon' && step === 'file' ? 'Amazon-Bestellverlauf' : 'Kontoauszug importieren' }}</h2>
        <button class="btn icon" @click="emit('close')" aria-label="Schließen"><ha-icon icon="mdi:close"></ha-icon></button>
      </header>

      <template v-if="step === 'file'">
        <div class="seg imp-source">
          <button :class="{ on: source === 'csv' }" @click="source = 'csv'"><ha-icon icon="mdi:file-delimited-outline"></ha-icon>CSV</button>
          <button :class="{ on: source === 'pdf' }" @click="source = 'pdf'"><ha-icon icon="mdi:file-pdf-box"></ha-icon>PDF</button>
          <button v-if="paperless.available" :class="{ on: source === 'paperless' }" @click="source = 'paperless'"><ha-icon icon="mdi:file-document-check-outline"></ha-icon>Paperless</button>
          <button :class="{ on: source === 'photo' }" @click="source = 'photo'"><ha-icon icon="mdi:cellphone-screenshot"></ha-icon>Fotos</button>
          <button :class="{ on: source === 'amazon' }" @click="source = 'amazon'"><ha-icon icon="mdi:package-variant-closed"></ha-icon>Amazon</button>
        </div>
        <p v-if="source === 'csv'" class="muted small">CSV-Export der Umsätze aus dem Online-Banking. Jede Buchung wird gegen alles Erfasste geprüft;
          nichts wird übernommen, bevor du die Zuordnung freigibst.</p>
        <p v-else-if="source === 'pdf'" class="muted small">Kontoauszug als PDF aus dem Online-Banking, gern mehrere. Eingescannte Seiten
          werden per Texterkennung gelesen; alles bleibt auf diesem Gerät. Stimmt die Summe nicht mit dem Kontostand überein, wird es gemeldet.</p>
        <p v-else-if="source === 'paperless'" class="muted small">Kontoauszüge, die in Paperless das Schlagwort „{{ paperless.tag }}“ haben. Es wird
          immer ein Auszug gelesen und mit seinen Buchungen verknüpft; nichts wird übernommen, bevor du die Zuordnung freigibst.</p>
        <AmazonImport v-if="source === 'amazon'" :store="s" @close="emit('close')"></AmazonImport>
        <p v-else-if="source === 'photo'" class="muted small">Bildschirmfotos der Umsatzliste aus der Banking-App, gern mehrere, auch überlappend. Der Text wird
          auf diesem Gerät gelesen, die Bilder verlassen es nicht. Prüfe die gelesenen Zeilen, bevor du weitergehst.</p>
        <div v-if="source !== 'amazon'" class="haf-form">
          <label v-if="source === 'csv'" class="wide">Datei<input type="file" accept=".csv,.txt,text/csv" @change="pick" /></label>
          <label v-else-if="source === 'pdf'" class="wide">PDF
            <span class="btn file imp-pick" :class="{ disabled: photo.busy }"><ha-icon icon="mdi:file-pdf-box"></ha-icon>{{ photo.lines.length ? 'Weitere PDFs wählen' : 'PDF wählen' }}
              <input type="file" accept="application/pdf,.pdf" multiple @change="pickPhotos" :disabled="photo.busy" hidden /></span>
          </label>
          <div v-else-if="source === 'paperless'" class="wide imp-docs">
            <p v-if="paperless.loading" class="muted small">Liste wird geladen …</p>
            <div v-else-if="paperless.error" class="error">{{ paperless.error }}</div>
            <p v-else-if="paperless.docs && !paperless.docs.length" class="muted small">Kein Dokument ist zum Import markiert.</p>
            <template v-else>
              <button v-for="d in paperless.docs" :key="d.id" type="button" class="btn imp-doc" :class="{ on: photo.doc && photo.doc.id === d.id }"
                :disabled="photo.busy" @click="pickDoc(d)"><ha-icon icon="mdi:file-pdf-box"></ha-icon><span class="ellipsis">{{ d.title }}</span>
                <span class="muted small">{{ dateLabel(d.created) }}</span></button>
            </template>
            <button type="button" class="btn text small-btn" :disabled="paperless.loading || photo.busy" @click="loadDocs">Neu laden</button>
          </div>
          <label v-else class="wide">Bilder
            <span class="btn file imp-pick" :class="{ disabled: photo.busy }"><ha-icon icon="mdi:image-plus-outline"></ha-icon>{{ photo.lines.length ? 'Weitere Bilder wählen' : 'Bilder wählen' }}
              <input type="file" accept="image/*" multiple @change="pickPhotos" :disabled="photo.busy" hidden /></span>
          </label>
          <label>Konto
            <select v-model="file.accountId">
              <option :value="null">– wählen –</option>
              <option v-for="a in s.data.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </label>
        </div>
        <template v-if="source === 'pdf' || source === 'photo' || source === 'paperless'">
          <div v-if="photo.busy" class="imp-progress"><span class="muted small">{{ photo.status }}</span>
            <span class="bar"><span :style="{ width: Math.round(photo.part * 100) + '%' }"></span></span></div>
          <div v-if="photo.error" class="error">{{ photo.error }}</div>
          <template v-if="photo.lines.length">
            <p><b>{{ bookings.length }}</b> Umsätze aus {{ photo.shots.length }} {{ shotWord }}
              <span v-if="photo.lines.length > bookings.length" class="warn"> · {{ photo.lines.length - bookings.length }} ohne Datum oder Betrag</span>
              <button class="btn text small-btn" @click="clearPhotos">Alle verwerfen</button></p>
            <div class="imp-ocr">
              <div v-for="(l, i) in photo.lines" :key="i" class="imp-ocr-row" :class="{ open: !photoOk(l), unsure: !l.sure }">
                <input type="date" v-model="l.date" aria-label="Datum" />
                <input class="grow" v-model="l.counterparty" placeholder="Gegenpartei" aria-label="Gegenpartei" />
                <button class="btn icon sign" :class="{ income: l.type === 'income' }" @click="l.type = l.type === 'income' ? 'expense' : 'income'"
                  :aria-label="l.type === 'income' ? 'Eingang' : 'Ausgang'" :title="l.type === 'income' ? 'Eingang (antippen: Ausgang)' : 'Ausgang (antippen: Eingang)'">{{ l.type === 'income' ? '+' : '−' }}</button>
                <input class="amount" v-model="l.amountText" inputmode="decimal" aria-label="Betrag" />
                <button class="btn icon" @click="removeLine(i)" aria-label="Zeile entfernen"><ha-icon icon="mdi:close"></ha-icon></button>
                <span v-if="l.note || l.pending" class="imp-ocr-note muted small">{{ l.note }}<template v-if="l.pending"> · vorgemerkt</template></span>
              </div>
            </div>
            <p class="muted small">Gelb: bitte prüfen (Datum, Vorzeichen oder Name unsicher). Vorgemerkte Umsätze besser erst nach der Buchung importieren.</p>
          </template>
        </template>
        <div v-if="source === 'csv' && file.error" class="error">{{ file.error }}</div>
        <template v-if="source === 'csv' && file.det">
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
        <div v-if="source !== 'amazon'" class="row">
          <span class="spacer"></span>
          <button class="btn primary" :disabled="!file.accountId || !bookings.length || busy || photo.busy || (source === 'csv' && !file.det)" @click="check">Prüfen</button>
        </div>
      </template>

      <template v-else-if="step === 'review'">
        <div class="imp-sum">
          <span><b>{{ counts.import }}</b> übernehmen</span>
          <span :class="{ warn: counts.open }"><b>{{ counts.open }}</b> ohne Zuordnung</span>
          <span><b>{{ counts.skip }}</b> überspringen</span>
          <span v-if="counts.booked"><b>{{ counts.booked }}</b> als Umbuchung</span>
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
          <div v-for="(l, i) in shown" :key="i" class="imp-row" :class="{ open: needsChoice(l), dup: l.status === 'duplicate', unsure: unsure(l) }">
            <div class="imp-head">
              <span class="tx-main"><span class="tx-title">{{ merchantOf(l) || label(l) }}</span>
                <span class="tx-sub">{{ dateLabel(l.date) }}<template v-if="merchantOf(l)"> · {{ l.suggestion.via ? 'über ' + l.suggestion.via : l.counterparty }}</template><template v-if="l.counterparty && l.note"> · {{ l.note }}</template></span></span>
              <span class="num strong" :class="{ income: l.type === 'income' }">{{ l.type === 'income' ? '+' : '−' }}{{ euro(l.amount) }}</span>
            </div>
            <div v-if="l.status === 'duplicate'" class="imp-note muted small">
              schon vorhanden<template v-if="l.existing && l.existing.id"> ({{ dateLabel(l.existing.date) }}<template v-if="l.existing.item_name">, {{ l.existing.item_name }}</template><template v-if="l.existing.item_archived">, Posten archiviert</template>)</template><template v-else-if="l.existing && l.existing.state === 'deleted'"> (früher importiert und gelöscht)</template><template v-else-if="l.existing && l.existing.state === 'skipped'"> (früher übersprungen)</template><template v-else-if="l.existing && l.existing.state === 'transfer'"> (als Umbuchung)</template>
            </div>
            <div v-else class="imp-choice">
              <select v-model="l.choice" @change="onChoice(l)" :aria-label="'Zuordnung ' + label(l)">
                <template v-if="l.status === 'similar'">
                  <option value="link">schon erfasst am {{ dateLabel(l.existing.date) }} ({{ l.existing.note || l.existing.item_name || euro(l.existing.amount) }}) – verknüpfen</option>
                </template>
                <option v-if="l.type === 'expense'" value="">{{ l.status === 'similar' ? '– oder als neue Buchung zuordnen –' : '– zuordnen –' }}</option>
                <option v-else value="">Einnahme ohne Posten</option>
                <option value="skip">überspringen</option>
                <optgroup v-if="transferItems.length" label="Umbuchung zwischen euren Konten (Ist-Wert im Monat)">
                  <option v-for="it in transferItems" :key="'t' + it.id" :value="'t:' + it.id">{{ transferLabel(it) }}</option>
                </optgroup>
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
              <label v-if="l.counterparty && l.choice && l.choice !== 'link' && l.choice !== 'new'" class="check small" title="Künftig automatisch so zuordnen"><input type="checkbox" v-model="l.remember" @change="onRemember(l)" />Regel</label>
            </div>
            <div v-if="l.ruleFrom && l.status !== 'duplicate'" class="imp-note muted small">wie „{{ l.ruleFrom }}“ (neue Regel)</div>
            <div v-else-if="l.suggestion.reason && l.status !== 'duplicate'" class="imp-note muted small">
              <span v-if="l.suggestion.confidence_label && l.choice === l.initial" class="imp-conf" :class="l.suggestion.confidence_label"
                :title="'Sicherheit des Vorschlags: ' + Math.round((l.suggestion.confidence || 0) * 100) + ' %'">{{ l.suggestion.confidence_label }}</span>
              Vorschlag: {{ l.suggestion.reason }}</div>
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
          {{ result.counts.imported }} übernommen<template v-if="result.counts.transfers">, {{ result.counts.transfers }} als Umbuchung</template><template v-if="result.counts.linked">, {{ result.counts.linked }} mit vorhandenen verknüpft</template><template v-if="result.counts.skipped">, {{ result.counts.skipped }} übersprungen</template><template v-if="result.counts.duplicate">, {{ result.counts.duplicate }} waren schon da</template>.</p>
        <p v-if="docNote && photo.doc" class="muted small">{{ docNote }}</p>
        <div class="seg small imp-tools">
          <button :class="{ on: summaryFilter === 'all' }" @click="summaryFilter = 'all'">Alle</button>
          <button :class="{ on: summaryFilter === 'new' }" @click="summaryFilter = 'new'">Übernommen</button>
          <button :class="{ on: summaryFilter === 'rest' }" @click="summaryFilter = 'rest'">Nicht übernommen</button>
        </div>
        <div class="imp-list">
          <div v-for="(l, i) in summaryShown" :key="i" class="imp-row" :class="{ dup: !['imported', 'transfer'].includes(l.result) }">
            <div class="imp-head">
              <span class="tx-main"><span class="tx-title">{{ label(l) }}</span>
                <span class="tx-sub">{{ dateLabel(l.date) }} · {{ assignment(l) }}<template v-if="l.remember"> · Regel gespeichert</template></span></span>
              <span class="num strong" :class="{ income: l.type === 'income' }">{{ l.type === 'income' ? '+' : '−' }}{{ euro(l.amount) }}</span>
            </div>
          </div>
        </div>
        <p class="muted small">Zuordnungen lassen sich später unter Ausgaben ändern (Buchung antippen).</p>
        <div class="row"><span class="spacer"></span><button class="btn" @click="again">Weiterer Import</button><button class="btn primary" @click="emit('close')">Fertig</button></div>
      </template>
    </div>
  </div>`,
};
