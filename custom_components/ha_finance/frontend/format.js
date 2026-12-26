// Formatierung und Eingabe-Parsing (deutsch, Euro, Cent als Ganzzahl).
import { ref, watch } from "./vendor/vue.esm-browser.prod.js";

/** ref, das sich je Gerät merkt (auf-/zugeklappt); funktioniert auch ohne Speicherzugriff. */
export function remember(key, initial) {
  let value = initial;
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) value = JSON.parse(raw);
  } catch (_e) { /* privater Modus */ }
  const r = ref(value);
  watch(r, (v) => {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (_e) { /* egal */ }
  }, { deep: true });
  return r;
}

export const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
export const MONTHS_LONG = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

export const INTERVALS = [
  { value: 1, label: "monatlich" },
  { value: 2, label: "alle 2 Monate" },
  { value: 3, label: "vierteljährlich" },
  { value: 6, label: "halbjährlich" },
  { value: 12, label: "jährlich" },
  { value: 0, label: "bestimmte Monate" },
];

const eur2 = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const eur0 = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const num2 = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 });

/** Cent -> "1.234,56 €" */
export function euro(cents) {
  return eur2.format((cents || 0) / 100);
}

/** Cent -> "1.235 €" (ohne Nachkommastellen, für große Kennzahlen) */
export function euro0(cents) {
  return eur0.format(Math.round((cents || 0) / 100));
}

/** Cent -> "1234,56" (für Eingabefelder und CSV) */
export function plain(cents) {
  return num2.format((cents || 0) / 100).replace(/\./g, "");
}

export function percent(fraction) {
  return pct.format(fraction || 0);
}

/** "1.234,56" / "1234.56" / "12" -> Cent (int) oder null bei ungültiger Eingabe */
export function parseEuro(text) {
  if (typeof text === "number") return Math.round(text * 100);
  let s = String(text ?? "").replace(/[€\s]/g, "");
  if (!s) return null;
  const negative = s.startsWith("-");
  if (negative) s = s.slice(1);
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return negative ? -cents : cents;
}

/** "Kaffee (ca.)" -> "Kaffee", "Kino  ca." -> "Kino" */
export function displayName(name) {
  const text = String(name || "").replace(/\([^)]*\)/g, " ").replace(/(^|\s)ca\.?(?=\s|$)/gi, " ");
  return text.replace(/\s+/g, " ").trim() || String(name || "").trim();
}

export function monthKey(year, month) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function currentMonthKey() {
  const d = new Date();
  return monthKey(d.getFullYear(), d.getMonth() + 1);
}

export function todayIso() {
  const d = new Date();
  return `${monthKey(d.getFullYear(), d.getMonth() + 1)}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "2026-03" -> "März 2026" */
export function monthLabel(key) {
  if (!key) return "";
  const [y, m] = key.split("-").map(Number);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}

/** "2026-03-15" -> "15.03.2026" */
export function dateLabel(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

/** Überschrift einer Buchung: sprechende Notiz, sonst Gegenpartei (Kartentexte und Nummern sagen nichts). */
export function txTitle(r, fallback = "") {
  return r.note && !/^\d|Uhr|Einkauf|KAUFUMSATZ/.test(r.note) ? r.note : r.counterparty || r.note || fallback || "Buchung";
}

/** Eindeutiger Schlüssel einer Buchung bzw. eines Teils in Listen. */
export function txKey(r) {
  return r.part ? `${r.id}.${r.part}` : r.id;
}

export function intervalLabel(item) {
  const found = INTERVALS.find((i) => i.value === item.interval);
  let text = found ? found.label : `alle ${item.interval} Monate`;
  if (item.interval === 0) {
    text = (item.months || []).map((m) => MONTHS[m - 1]).join(", ") || "keine Monate";
  } else if (item.interval > 1) {
    text += item.start_month ? ` ab ${MONTHS[item.start_month - 1]}` : " · Fälligkeit offen";
  }
  return text;
}

export function occurrences(item) {
  if (item.interval === 0) return (item.months || []).length;
  return 12 / (item.interval || 1);
}

/** Betrag, der in Monat key gilt (letzter gültig-ab <= key). */
export function amountAt(item, key) {
  let best = null;
  for (const [from, amount] of item.amounts || []) {
    if (from <= key && (!best || from >= best[0])) best = [from, amount];
  }
  return best ? best[1] : 0;
}

export function monthlyEquivalent(item, key) {
  return (amountAt(item, key) * occurrences(item)) / 12;
}

/** CSV mit Semikolon, deutsche Dezimalzahlen, BOM für Excel */
export function downloadCsv(filename, rows) {
  const esc = (v) => {
    const s = String(v ?? "");
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = "﻿" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
  downloadBlob(filename, new Blob([text], { type: "text/csv;charset=utf-8" }));
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
