// Kontoauszüge (CSV) einlesen: Kodierung, Trennzeichen, Kopfzeile und Spalten erkennen.
import { parseEuro } from "./format.js";

/** Bytes -> Text: UTF-8, sonst Windows-1252 (ältere Bankexporte). */
export function decode(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer).replace(/^﻿/, "");
  } catch (_e) {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

/** CSV mit Anführungszeichen; Trennzeichen wird erkannt. */
export function parseCsv(text) {
  const sample = text.split(/\r?\n/).slice(0, 40).join("\n");
  const count = (ch) => (sample.match(new RegExp(ch === "\t" ? "\t" : `\\${ch}`, "g")) || []).length;
  const delim = [";", ",", "\t"].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return { delim, rows: rows.map((r) => r.map((c) => c.trim())) };
}

const norm = (s) =>
  String(s || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9/()*€ ]+/g, " ").replace(/\s+/g, " ").trim();

// Spaltennamen gängiger Banken (Sparkasse, Volksbank, DKB, ING, comdirect, N26, Consorsbank …)
const FIELDS = {
  date: ["buchungstag", "buchungsdatum", "buchung", "datum", "booking date", "date", "valuta", "wertstellung"],
  amount: ["betrag (€)", "betrag (eur)", "betrag", "umsatz in eur", "umsatz", "amount (eur)", "amount"],
  debit: ["soll", "ausgang", "belastung"],
  credit: ["haben", "eingang", "gutschrift"],
  counterparty: [
    "beguenstigter/zahlungspflichtiger", "name zahlungsbeteiligter", "zahlungsempfaenger*in", "zahlungspflichtige*r",
    "auftraggeber / beguenstigter", "auftraggeber/beguenstigter", "auftraggeber/empfaenger", "empfaenger",
    "zahlungsempfaenger", "auftraggeber", "partner name", "payee", "name",
  ],
  iban: ["kontonummer/iban", "iban zahlungsbeteiligter", "iban auftraggeber", "iban", "partner iban", "account number"],
  own: ["auftragskonto", "iban auftragskonto", "eigene iban"],
  note: ["verwendungszweck", "vorgang/verwendungszweck", "payment reference", "beschreibung", "buchungstext", "text"],
};

function findColumn(header, names, taken) {
  const cells = header.map(norm);
  for (const name of names) {
    const exact = cells.findIndex((c, i) => !taken.has(i) && c === name);
    if (exact >= 0) return exact;
  }
  for (const name of names) {
    const part = cells.findIndex((c, i) => !taken.has(i) && c.startsWith(name));
    if (part >= 0) return part;
  }
  return -1;
}

/** Kopfzeile und Spalten erkennen. Rückgabe: { headerRow, columns: {feld: index}, header } */
export function detect(rows) {
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const header = rows[r];
    if (header.length < 3) continue;
    const taken = new Set();
    const columns = {};
    for (const field of ["own", "date", "amount", "debit", "credit", "counterparty", "iban", "note"]) {
      const idx = findColumn(header, FIELDS[field], taken);
      columns[field] = idx;
      if (idx >= 0) taken.add(idx);
    }
    if (columns.date >= 0 && (columns.amount >= 0 || (columns.debit >= 0 && columns.credit >= 0))) {
      return { headerRow: r, columns, header };
    }
  }
  return null;
}

/** "31.12.2026", "31.12.26", "2026-12-31" -> "2026-12-31" oder null */
export function parseDate(text) {
  const t = String(text || "").trim();
  let m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Zeilen in Buchungen umwandeln (Betrag in Cent, Vorzeichen -> Typ). */
export function toBookings(rows, { headerRow, columns }) {
  const out = [];
  let dropped = 0;
  const get = (row, idx) => (idx >= 0 && idx < row.length ? row[idx] : "");
  for (const row of rows.slice(headerRow + 1)) {
    if (!row.some((c) => c)) continue;
    const date = parseDate(get(row, columns.date));
    let cents = null;
    if (columns.amount >= 0) cents = parseEuro(get(row, columns.amount));
    else {
      const debit = parseEuro(get(row, columns.debit) || "0") || 0;
      const credit = parseEuro(get(row, columns.credit) || "0") || 0;
      cents = Math.abs(credit) - Math.abs(debit);
    }
    if (!date || cents === null || cents === 0) {
      dropped++;
      continue;
    }
    out.push({
      date,
      amount: Math.abs(cents),
      type: cents < 0 ? "expense" : "income",
      counterparty: get(row, columns.counterparty).slice(0, 200),
      counterparty_iban: get(row, columns.iban).replace(/\s+/g, "").toUpperCase(),
      note: get(row, columns.note).replace(/\s+/g, " ").slice(0, 300),
    });
  }
  return { bookings: out, dropped };
}

/** Eigene IBAN: im Vorspann (DKB, ING) oder in der Spalte Auftragskonto (Sparkasse, Volksbank). */
export function preambleIbans(rows, headerRow, ownColumn = -1) {
  const own = ownColumn >= 0 ? rows.slice(headerRow + 1, headerRow + 6).map((r) => r[ownColumn] || "") : [];
  const text = [...rows.slice(0, Math.max(0, headerRow)).flat(), ...own].join(" ").replace(/\s+/g, "");
  return [...text.toUpperCase().matchAll(/[A-Z]{2}\d{2}[A-Z0-9]{12,30}/g)].map((m) => m[0]);
}
