// Amazon-Bestellverlauf einlesen und vorhandenen Kontobuchungen zuordnen. Es entstehen nie neue Buchungen:
// passende Abbuchungen bekommen die Artikel in die Notiz und wahlweise einen Bereich oder Posten.
import { computed, reactive, ref } from "./vendor/vue.esm-browser.prod.js";
import { decode, parseCsv } from "./csv.js";
import { dateLabel, displayName, euro } from "./format.js";

// ------------------------------------------------------------------ Lesen

/** "24.99", "1,234.56", "24,99 €", "EUR 1.234,56" -> Cent */
export function money(text) {
  let s = String(text ?? "").replace(/[^\d.,-]/g, "");
  if (!s || !/\d/.test(s)) return null;
  const neg = s.startsWith("-");
  s = s.replace(/-/g, "");
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  const dec = lastComma > lastDot ? "," : ".";
  const decPos = Math.max(lastComma, lastDot);
  if (decPos >= 0 && s.length - decPos - 1 <= 2) {
    s = s.slice(0, decPos).replace(/[.,]/g, "") + "." + s.slice(decPos + 1);
  } else s = s.replace(/[.,]/g, "");
  const n = Math.round(parseFloat(s) * 100);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

const MONTHS_EN = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTHS_DE = ["jan", "feb", "mär", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "dez"];

/** ISO, "03/14/2024", "14.03.2024", "March 14, 2024", "14. März 2024" -> "2024-03-14" */
export function isoDate(text) {
  const s = String(text ?? "").trim();
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  m = s.match(/([A-Za-zäÄ]{3})[a-zä]*\.? (\d{1,2}),? (\d{4})/);
  if (m) {
    const i = MONTHS_EN.indexOf(m[1].toLowerCase());
    if (i >= 0) return `${m[3]}-${String(i + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  m = s.match(/(\d{1,2})\.? ([A-Za-zäÄ]{3})[a-zä]*\.? (\d{4})/);
  if (m) {
    const i = MONTHS_DE.indexOf(m[2].toLowerCase());
    if (i >= 0) return `${m[3]}-${String(i + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

const COLS = {
  order: ["order id", "bestellnummer", "order number", "bestell-nr"],
  date: ["order date", "bestelldatum", "date", "datum"],
  ship: ["ship date", "versanddatum", "shipment date"],
  name: ["product name", "produktname", "title", "artikel", "items", "artikelbezeichnung"],
  qty: ["quantity", "menge", "anzahl"],
  total: ["total owed", "gesamtbetrag", "item total", "total", "betrag", "summe"],
  status: ["order status", "bestellstatus", "status"],
  payments: ["payments", "zahlungen"],
  currency: ["currency", "währung"],
};

function columns(header) {
  const h = header.map((x) => String(x || "").trim().toLowerCase());
  const out = {};
  for (const [key, names] of Object.entries(COLS)) {
    out[key] = -1;
    for (const n of names) {
      const i = h.indexOf(n);
      if (i >= 0) { out[key] = i; break; }
    }
  }
  return out;
}

/**
 * Zeilen einer Bestellverlaufs-CSV -> Lieferungen [{key, order_id, date, ship_date, amount, items}].
 * Amazon-Datenexport (eine Zeile je Artikel, „Total Owed“) wird nach Bestellung und Versanddatum gebündelt;
 * Exporte mit einer Zeile je Bestellung (Browser-Erweiterungen) werden über „payments“ in Abbuchungen geteilt.
 */
export function shipmentsFromCsv(text) {
  const rows = parseCsv(text).rows.filter((r) => r.some((c) => String(c).trim()));
  if (rows.length < 2) return { shipments: [], error: "Datei ist leer." };
  const col = columns(rows[0]);
  if (col.order < 0 || col.total < 0 || (col.date < 0 && col.ship < 0)) {
    return { shipments: [], error: "Das sieht nicht nach einem Amazon-Bestellverlauf aus (Spalten Bestellnummer, Datum, Betrag fehlen)." };
  }
  const get = (r, k) => (col[k] >= 0 ? String(r[col[k]] ?? "").trim() : "");
  const groups = new Map();
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const order = (get(r, "order").match(/\d{3}-\d{7}-\d{7}|D\d{2}-\d{7}-\d{7}/) || [get(r, "order")])[0];
    const status = get(r, "status").toLowerCase();
    if (!order || /cancel|storniert/.test(status)) { skipped++; continue; }
    if (col.currency >= 0 && get(r, "currency") && !/eur|€/i.test(get(r, "currency"))) { skipped++; continue; }
    const date = isoDate(get(r, "date")) || isoDate(get(r, "ship"));
    const ship = isoDate(get(r, "ship")) || date;
    const total = money(get(r, "total"));
    if (!date || !total || total <= 0) { skipped++; continue; }
    const payments = col.payments >= 0 ? paymentsOf(get(r, "payments")) : [];
    const names = get(r, "name").split(/;\s*(?=\S)/).map((n) => n.trim()).filter(Boolean);
    if (payments.length) {
      // eine Zeile je Bestellung mit Abbuchungen: je Abbuchung eine „Lieferung“
      payments.forEach((p, i) => groups.set(`${order}|${p.date}|${i}`, {
        key: `${order}|${p.date}|${i}`, order_id: order, date, ship_date: p.date, amount: p.amount,
        items: names.map((name) => ({ name })),
      }));
      continue;
    }
    const key = `${order}|${ship}`;
    const g = groups.get(key) || { key, order_id: order, date, ship_date: ship, amount: 0, items: [] };
    g.amount += total;
    const qty = parseInt(get(r, "qty"), 10) || 1;
    for (const name of names) g.items.push({ name: qty > 1 ? `${qty}× ${name}` : name, qty });
    groups.set(key, g);
  }
  return { shipments: [...groups.values()], skipped };
}

/** "Visa ending in 1234: March 14, 2024: €24.99; …" -> [{date, amount}] */
function paymentsOf(text) {
  const out = [];
  for (const part of String(text || "").split(/;/)) {
    const bits = part.split(":").map((b) => b.trim());
    if (bits.length < 3) continue;
    const date = isoDate(bits[bits.length - 2]);
    const amount = money(bits[bits.length - 1]);
    if (date && amount > 0) out.push({ date, amount });
  }
  return out;
}

/** Dateien aus einem ZIP lesen (Amazon-Datenanfrage „Your Orders.zip“), nur die Bestellverlaufs-CSVs. */
export async function csvFromZip(buffer) {
  const view = new DataView(buffer);
  let eocd = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("ZIP-Datei nicht lesbar");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const texts = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!/order.?history|bestell/i.test(name) || !/\.csv$/i.test(name) || /digital|return|refund/i.test(name)) continue;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = new Uint8Array(buffer, start, size);
    let bytes;
    if (method === 0) bytes = data;
    else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    } else continue;
    texts.push(decode(bytes));
  }
  if (!texts.length) throw new Error("Im ZIP fehlt der Bestellverlauf (Retail.OrderHistory…csv).");
  return texts;
}

export async function readOrderFiles(files) {
  const all = [];
  let skipped = 0;
  const errors = [];
  for (const f of files) {
    try {
      const buf = await f.arrayBuffer();
      const texts = /\.zip$/i.test(f.name) || f.type.includes("zip") ? await csvFromZip(buf) : [decode(buf)];
      for (const t of texts) {
        const res = shipmentsFromCsv(t);
        if (res.error) errors.push(`${f.name}: ${res.error}`);
        all.push(...res.shipments);
        skipped += res.skipped || 0;
      }
    } catch (err) {
      errors.push(`${f.name}: ${err.message || err}`);
    }
  }
  const unique = [...new Map(all.map((s) => [s.key, s])).values()];
  return { shipments: unique, skipped, errors };
}

// ------------------------------------------------------------------ Oberfläche

export const AmazonImport = {
  props: { store: { type: Object, required: true } },
  emits: ["close"],
  setup(props, { emit }) {
    const s = props.store;
    const state = reactive({ busy: false, error: "", read: null, result: null, done: null, showUnmatched: false });
    const rows = ref([]);

    const pick = async (ev) => {
      const files = [...(ev.target.files || [])];
      ev.target.value = "";
      if (!files.length) return;
      Object.assign(state, { busy: true, error: "", result: null, done: null });
      try {
        const read = await readOrderFiles(files);
        state.read = read;
        if (read.errors.length) state.error = read.errors.join(" ");
        if (!read.shipments.length) return;
        // nur Lieferungen ab der ältesten erfassten Buchung prüfen
        const res = await s.call("amazon_match", { shipments: read.shipments });
        state.result = res;
        rows.value = res.matches.map((m) => reactive({
          ...m, take: m.confidence >= 0.8, choice: m.tx.item_id ? `i:${m.tx.item_id}` : m.tx.category_id ? `c:${m.tx.category_id}` : "",
        }));
      } catch (err) {
        state.error = err.message || String(err);
      } finally {
        state.busy = false;
      }
    };

    const items = computed(() => (s.data?.items || []).filter((i) => i.active && i.type === "expense"));
    const itemsByCat = computed(() => (s.data?.categories || []).map((c) => ({
      ...c, items: items.value.filter((i) => i.category_id === c.id),
    })).filter((g) => g.items.length));
    const chosen = computed(() => rows.value.filter((r) => r.take));

    const apply = async () => {
      state.busy = true;
      try {
        const links = chosen.value.map((r) => {
          const [kind, id] = (r.choice || ":").split(":");
          return {
            key: r.key, order_id: r.order_id, tx_id: r.tx_id, note: r.note,
            item_id: kind === "i" ? Number(id) : null, category_id: kind === "c" ? Number(id) : null,
          };
        });
        state.done = await s.call("amazon_apply", { links });
        await s.reload();
      } catch (err) {
        s.notify(err.message || "Übernehmen fehlgeschlagen");
      } finally {
        state.busy = false;
      }
    };
    const conf = (r) => (r.confidence >= 0.95 ? "sicher" : r.confidence >= 0.8 ? "wahrscheinlich" : "unsicher");
    const articles = (r) => r.items.map((i) => i.name).join(" · ");

    return { s, state, rows, pick, itemsByCat, chosen, apply, conf, articles, euro, dateLabel, displayName, emit };
  },
  template: `
  <div class="imp-amazon">
    <p class="muted small">Bestellverlauf von Amazon (Datenanfrage unter „Konto › Datenschutz › Meine Daten anfordern“ als ZIP,
      oder eine CSV mit Bestellnummer, Datum und Betrag). Passende Abbuchungen bekommen die Artikel in die Notiz; es wird
      nichts neu gebucht, also auch nichts doppelt.</p>
    <div class="haf-form">
      <label class="wide">Bestellverlauf
        <span class="btn file imp-pick" :class="{ disabled: state.busy }"><ha-icon icon="mdi:package-variant-closed"></ha-icon>{{ state.result ? 'Andere Datei wählen' : 'ZIP oder CSV wählen' }}
          <input type="file" accept=".zip,.csv,application/zip,text/csv" multiple @change="pick" :disabled="state.busy" hidden /></span>
      </label>
    </div>
    <div v-if="state.busy" class="muted small">Wird gelesen …</div>
    <div v-if="state.error" class="error">{{ state.error }}</div>

    <template v-if="state.done">
      <p><b>{{ state.done.linked }}</b> Buchungen mit Amazon-Artikeln ergänzt.</p>
      <div class="row"><span class="spacer"></span><button class="btn primary" @click="emit('close')">Fertig</button></div>
    </template>
    <template v-else-if="state.result">
      <p><b>{{ rows.length }}</b> {{ rows.length === 1 ? 'Lieferung passt zu einer Buchung' : 'Lieferungen passen zu Buchungen' }}
        <span class="muted"> · {{ state.result.unmatched.length }} ohne Buchung<template v-if="state.result.already"> · {{ state.result.already }} schon verknüpft</template></span></p>
      <div class="imp-list">
        <div v-for="r in rows" :key="r.key" class="imp-row" :class="{ unsure: r.confidence < 0.8 }">
          <div class="imp-head">
            <label class="check"><input type="checkbox" v-model="r.take" :aria-label="'Übernehmen ' + r.order_id" /></label>
            <span class="tx-main"><span class="tx-title">{{ articles(r) || 'Bestellung ' + r.order_id }}</span>
              <span class="tx-sub">{{ dateLabel(r.tx.date) }} · {{ r.tx.counterparty }} · Bestellung {{ r.order_id }}</span></span>
            <span class="num strong">−{{ euro(r.amount) }}</span>
          </div>
          <div class="imp-choice">
            <select v-model="r.choice" :aria-label="'Zuordnung ' + r.order_id">
              <option value="">– Zuordnung lassen –</option>
              <optgroup v-for="g in itemsByCat" :key="'g' + g.id" :label="g.name">
                <option v-for="it in g.items" :key="it.id" :value="'i:' + it.id">{{ displayName(it.name) }}</option>
              </optgroup>
              <optgroup label="Einzelausgabe im Bereich">
                <option v-for="c in s.data.categories" :key="'c' + c.id" :value="'c:' + c.id">{{ c.name }}</option>
              </optgroup>
            </select>
          </div>
          <div class="imp-note muted small"><span class="imp-conf" :class="conf(r)">{{ conf(r) }}</span> {{ r.reason }}</div>
        </div>
      </div>
      <details v-if="state.result.unmatched.length" class="cols">
        <summary class="muted small">{{ state.result.unmatched.length }} {{ state.result.unmatched.length === 1 ? 'Lieferung' : 'Lieferungen' }} ohne passende Buchung (z. B. mit Kreditkarte bezahlt oder Konto noch nicht importiert)</summary>
        <table class="haf-table sample"><tbody>
          <tr v-for="u in state.result.unmatched.slice(0, 60)" :key="u.key">
            <td>{{ dateLabel(u.ship_date || u.date) }}</td><td class="ellipsis">{{ u.items.map((i) => i.name).join(' · ') }}</td><td class="num">−{{ euro(u.amount) }}</td>
          </tr>
        </tbody></table>
      </details>
      <div class="row imp-foot">
        <span class="spacer"></span>
        <button class="btn primary" :disabled="!chosen.length || state.busy" @click="apply">{{ chosen.length }} übernehmen</button>
      </div>
    </template>
  </div>`,
};
