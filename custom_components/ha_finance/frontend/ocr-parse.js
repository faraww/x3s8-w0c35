// Umsätze aus der Texterkennung eines Bildschirmfotos (Banking-App, Online-Banking) oder dem Text eines PDF-Kontoauszugs lesen.
// Reine Funktionen ohne Browser, damit sie sich ohne Texterkennung prüfen lassen.

const MONTHS = {
  jan: 1, januar: 1, jänner: 1, feb: 2, februar: 2, mär: 3, mrz: 3, märz: 3, maerz: 3, apr: 4, april: 4, mai: 5,
  jun: 6, juni: 6, jul: 7, juli: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, okt: 10, oktober: 10,
  nov: 11, november: 11, dez: 12, dezember: 12,
};
// Betrag: optionales Vorzeichen, Tausenderpunkte, Komma und zwei Nachkommastellen, optional € / EUR
// nachgestelltes Vorzeichen wie in Kontoauszügen: "23,45-", "23,45 S" (Soll), "23,45 H" (Haben)
const AMOUNT_RE = /(^|[^\d,.])([+\-−–]?)\s?(\d{1,3}(?:[.\s']\d{3})+|\d+)\s?,\s?(\d{2})(?!\d)\s?(€|EUR|E|C)?(?:\s?([-−–+]|S|H)(?![A-Za-zÄÖÜäöü\d]))?/g;
const NUM_DATE_RE = /(?<!\d)(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}|\d{2})(?![\d,.]))?(?![\d,])/;
const NUM_DATE_ALL = new RegExp(NUM_DATE_RE.source, "g");
const WORD_DATE_RE = /(?<!\d)(\d{1,2})\.?\s+([A-Za-zÄÖÜäöü]{3,9})\.?(?:\s+(\d{4}))?/;
const RELATIVE_RE = /\b(heute|gestern|vorgestern)\b/i;
const IGNORE_RE = /kontostand|saldo|verfügbar|verfugbar|guthaben|kreditrahmen|dispo|vorgemerkt gesamt|summe|übertrag|uebertrag|kontoauszug nr|seite \d+ von/i;
// Spaltenköpfe für getrennte Ausgangs- und Eingangsspalten
const OUT_HEAD = /^(soll|belastung|lastschrift(en)?|ausgang|ausgaben|abgang)$/i;
const IN_HEAD = /^(haben|gutschrift(en)?|eingang|einnahmen|zugang)$/i;
const PENDING_RE = /vorgemerkt|ausstehend|in bearbeitung/i;

const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const valid = (y, m, d) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

/** Jahr ergänzen: ohne Jahresangabe das letzte Vorkommen bis heute. */
function withYear(day, month, year, today) {
  if (year != null) {
    const y = year < 100 ? 2000 + year : year;
    return valid(y, month, day) ? iso(y, month, day) : null;
  }
  let y = Number(today.slice(0, 4));
  if (iso(y, month, day) > today) y--;
  return valid(y, month, day) ? iso(y, month, day) : null;
}

function shift(today, days) {
  const dt = new Date(`${today}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - days);
  return dt.toISOString().slice(0, 10);
}

/** Erstes Datum im Text: {date, start, end} oder null. */
export function findDate(text, today) {
  const rel = RELATIVE_RE.exec(text);
  if (rel) {
    const back = { heute: 0, gestern: 1, vorgestern: 2 }[rel[1].toLowerCase()];
    return { date: shift(today, back), start: rel.index, end: rel.index + rel[0].length };
  }
  const n = NUM_DATE_RE.exec(text);
  if (n) {
    const date = withYear(Number(n[1]), Number(n[2]), n[3] != null ? Number(n[3]) : null, today);
    if (date) return { date, start: n.index, end: n.index + n[0].length };
  }
  const w = WORD_DATE_RE.exec(text);
  if (w) {
    const month = MONTHS[w[2].toLowerCase()];
    if (month) {
      const date = withYear(Number(w[1]), month, w[3] != null ? Number(w[3]) : null, today);
      if (date) return { date, start: w.index, end: w.index + w[0].length };
    }
  }
  return null;
}

/** Letzter Betrag im Text: {cents, sign: "-"|"+"|"", euro: bool, start, end} oder null. */
export function findAmount(text) {
  let last = null;
  for (const m of text.matchAll(AMOUNT_RE)) {
    const whole = m[3].replace(/[.\s']/g, "");
    const cents = Number(whole) * 100 + Number(m[4]);
    if (!cents) continue;
    const tail = m[6] || "";
    const sign = m[2] === "+" || tail === "+" || tail === "H" ? "+" : m[2] || tail ? "-" : "";
    const start = m.index + m[1].length;
    last = { cents, sign, euro: !!m[5], start, end: m.index + m[0].length };
  }
  return last;
}

/** Alle Datumsangaben (Zahlenform) aus einem Text entfernen, z. B. Buchungs- und Wertstellungstag. */
const withoutDates = (text) => text.replace(NUM_DATE_ALL, " ");

/** Jüngstes vollständiges Datum (mit Jahr) der Zeilen: Bezug für Daten ohne Jahr in Kontoauszügen. */
export function referenceDate(rows, today) {
  let best = null;
  for (const r of rows) {
    for (const m of r.text.matchAll(NUM_DATE_ALL)) {
      if (!m[3]) continue;
      const d = withYear(Number(m[1]), Number(m[2]), Number(m[3]), today);
      if (d && d <= today && (!best || d > best)) best = d;
    }
  }
  return best || today;
}

const clean = (text) =>
  text
    .replace(/[|©®™•·»«]+/g, " ")
    .replace(/^[^A-Za-zÄÖÜäöüß0-9]+/, "")
    .replace(/[\s\-–—:,;]+$/, "")
    .replace(/\s+/g, " ")
    .trim();

/** Wörter (mit bbox) zu Bildzeilen gruppieren, von oben nach unten, je Zeile links nach rechts. */
export function groupRows(words) {
  const hs = words.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b);
  const typical = hs[Math.floor(hs.length / 2)] || 0;
  const sorted = words
    .filter((w) => w.text && w.text.trim())
    // Symbole und Logos: kurze Zeichen ohne Buchstaben/Ziffern oder viel höher als Text
    .filter((w) => !(w.bbox.y1 - w.bbox.y0 > typical * 1.8 && !/[A-Za-zÄÖÜäöü0-9]{2}/.test(w.text)))
    .filter((w) => !/^[^A-Za-zÄÖÜäöü0-9+\-−–€]+$/.test(w.text))
    .map((w) => ({ ...w, cy: (w.bbox.y0 + w.bbox.y1) / 2, h: w.bbox.y1 - w.bbox.y0 }))
    .sort((a, b) => a.cy - b.cy);
  const rows = [];
  for (const w of sorted) {
    const row = rows.find((r) => Math.abs(r.cy - w.cy) < Math.max(6, Math.min(r.h, w.h) * 0.55));
    if (row) {
      row.words.push(w);
      row.cy = (row.cy * (row.words.length - 1) + w.cy) / row.words.length;
      row.h = Math.max(row.h, w.h);
    } else rows.push({ cy: w.cy, h: w.h, words: [w] });
  }
  rows.sort((a, b) => a.cy - b.cy);
  return rows.map((r) => {
    r.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    let text = "";
    const spans = [];
    for (const w of r.words) {
      if (text) text += " ";
      spans.push({ start: text.length, end: text.length + w.text.length, bbox: w.bbox });
      text += w.text;
    }
    return {
      text, spans, cy: r.cy, h: r.h,
      x0: Math.min(...r.words.map((w) => w.bbox.x0)), x1: Math.max(...r.words.map((w) => w.bbox.x1)),
    };
  });
}

/** Umrandung der Wörter, die den Textbereich [start, end) berühren. */
const boxOf = (row, start, end) => {
  const hit = row.spans.filter((s) => s.end > start && s.start < end);
  if (!hit.length) return null;
  return {
    x0: Math.min(...hit.map((s) => s.bbox.x0)), y0: Math.min(...hit.map((s) => s.bbox.y0)),
    x1: Math.max(...hit.map((s) => s.bbox.x1)), y1: Math.max(...hit.map((s) => s.bbox.y1)),
  };
};

/** Zeilen zu Einträgen: Zeilen mit kleinem Abstand gehören zusammen (Name, Betrag, Untertitel). */
export function groupEntries(rows) {
  if (!rows.length) return [];
  const hs = rows.map((r) => r.h).sort((a, b) => a - b);
  const h = hs[Math.floor(hs.length / 2)];
  const entries = [[rows[0]]];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].cy - rows[i - 1].cy > h * 1.9) entries.push([]);
    entries[entries.length - 1].push(rows[i]);
  }
  return entries;
}

/**
 * Buchungen aus den Bildzeilen.
 * options.today: JJJJ-MM-TT, options.width: Bildbreite, options.colorOf(bbox) -> "income"|"expense"|null
 * Ergebnis: [{date|null, amount (Cent), type, counterparty, note, pending, sure}]
 */
const EXPENSE_WORD_RE = /\b(lastschrift|kartenzahlung|dauerauftrag|abbuchung|kartenumsatz|bargeldauszahlung|geldautomat)\b/i;
const INCOME_WORD_RE = /\b(gutschrift|gehalt|lohn|bezüge|erstattung|zahlungseingang|kindergeld|rente)\b/i;

export function parseRows(rows, { today, width = 0, colorOf = null, dense = false } = {}) {
  today = referenceDate(rows, today);
  // getrennte Spalten Soll/Haben: Lage der Spaltenköpfe merken
  let outX = null;
  let inX = null;
  for (const r of rows) {
    const o = r.spans.find((sp) => OUT_HEAD.test(r.text.slice(sp.start, sp.end).trim()));
    const n = r.spans.find((sp) => IN_HEAD.test(r.text.slice(sp.start, sp.end).trim()));
    if (o && n) {
      outX = (o.bbox.x0 + o.bbox.x1) / 2;
      inX = (n.bbox.x0 + n.bbox.x1) / 2;
      break;
    }
  }
  const byColumn = (row, amount) => {
    if (outX == null) return null;
    const box = boxOf(row, amount.start, amount.end);
    if (!box) return null;
    const x = (box.x0 + box.x1) / 2;
    return Math.abs(x - inX) < Math.abs(x - outX) ? "income" : "expense";
  };
  const entries = groupEntries(rows).map((list) => {
    const lines = list.map((row) => {
      const ignore = IGNORE_RE.test(row.text);
      const amount = ignore ? null : findAmount(row.text);
      // Betrag rechts oder mit Euro-Zeichen / Vorzeichen, sonst eher eine Zahl im Text
      const isAmount = amount && (amount.euro || amount.sign || !width || amount.start > row.text.length * 0.5);
      return { row, ignore, amount: isAmount ? amount : null, date: findDate(row.text, today) };
    });
    const amounts = lines.filter((l) => l.amount);
    // Eintrag nur aus Kontostand/Übertrag: Betrag steht in eigener Zeile neben der Beschriftung
    const ignore = lines.some((l) => l.ignore);
    const skip = ignore && !dense && amounts.length === lines.filter((l) => l.ignore).length;
    return { lines, amounts, ignore, skip };
  });
  const first = entries.findIndex((e) => e.amounts.length && !e.skip);
  if (first < 0) return [];
  // Aufbau: Datum als Überschrift über den Buchungen oder Datum in jeder Buchung
  const headerLayout = entries.slice(0, first).some((e) => !e.amounts.length && e.lines.some((l) => l.date));

  const minusMarked = entries.some((e) => e.amounts.some((l) => l.amount.sign === "-"));
  const out = [];
  let header = null;
  for (const e of entries) {
    if (!e.amounts.length) {
      const d = e.lines.find((l) => l.date);
      if (d && !e.ignore) header = d.date.date;
      continue;
    }
    if (e.skip) continue;
    // mehrere Beträge in einem Eintrag (Zeilen ohne Abstand, z. B. Kontoauszug als Tabelle): je Betragszeile eine Buchung,
    // Zeilen ohne Betrag (Verwendungszweck) gehören zur Buchung darüber
    let groups = [e.lines];
    if (e.amounts.length > 1 || dense) {
      groups = [];
      for (const l of e.lines) {
        if (l.amount || !groups.length) groups.push([l]);
        else if (!l.ignore) groups[groups.length - 1].push(l);
      }
      groups = groups.filter((g) => g.some((l) => l.amount));
    }
    for (const lines of groups) {
      const amountLine = lines.find((l) => l.amount);
      const { amount } = amountLine;
      let date = null;
      let pending = false;
      const texts = [];
      for (const l of lines) {
        let text = l.row.text;
        const cut = (a, b) => (text = text.slice(0, a) + " ".repeat(b - a) + text.slice(b));
        if (l === amountLine) cut(amount.start, amount.end);
        if (l.date && !(l === amountLine && l.date.start < amount.end && l.date.end > amount.start)) {
          if (!date) date = l.date.date;
          cut(l.date.start, l.date.end);
        }
        if (PENDING_RE.test(text)) pending = true;
        text = clean(withoutDates(text));
        if (text && /[A-Za-zÄÖÜäöü]{2}/.test(text)) texts.push(text);
      }
      let type = byColumn(amountLine.row, amount) || (amount.sign === "+" ? "income" : amount.sign === "-" ? "expense" : null);
      if (!type && colorOf) type = colorOf(boxOf(amountLine.row, amount.start, amount.end));
      const words = texts.join(" ");
      if (!type && EXPENSE_WORD_RE.test(words)) type = "expense";
      if (!type && INCOME_WORD_RE.test(words)) type = "income";
      // Kontoauszug mit Minus vor Ausgaben: Beträge ohne Vorzeichen sind Eingänge
      if (!type && dense && minusMarked) type = "income";
      const counterparty = texts[0] || "";
      out.push({
        date: date || (headerLayout ? header : null),
        amount: amount.cents,
        type: type || "expense",
        counterparty: counterparty.slice(0, 200),
        note: texts.slice(1).join(" · ").slice(0, 300),
        pending,
        sure: !!type && !!(date || header) && counterparty.length >= 2,
      });
    }
  }
  if (dense) out.check = checkBalance(rows, out);
  return out;
}

const BALANCE_RE = /kontostand|saldo|alter stand|neuer stand/i;

/**
 * Kontoauszug: Anfangs- und Endstand gegen die Summe der Buchungen prüfen. Fehlt genau ein Vorzeichen
 * (Texterkennung), wird diese Buchung umgedreht; passt es sonst nicht, werden alle Buchungen als unsicher markiert.
 */
function checkBalance(rows, out) {
  const stands = [];
  for (const r of rows) {
    if (!BALANCE_RE.test(r.text)) continue;
    const a = findAmount(withoutDates(r.text));
    if (a) stands.push(a.sign === "-" ? -a.cents : a.cents);
  }
  if (stands.length < 2 || !out.length) return null;
  const start = stands[0];
  const end = stands[stands.length - 1];
  const signed = (b) => (b.type === "income" ? b.amount : -b.amount);
  const diff = end - start - out.reduce((n, b) => n + signed(b), 0);
  if (diff === 0) return { ok: true, start, end };
  const flips = out.filter((b) => -2 * signed(b) === diff);
  if (flips.length === 1) {
    flips[0].type = flips[0].type === "income" ? "expense" : "income";
    return { ok: true, start, end, fixed: 1 };
  }
  for (const b of out) b.sure = false;
  return { ok: false, start, end, diff };
}

const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9äöüß]+/g, "");

/**
 * Mehrere Bildschirmfotos zusammenführen: überlappende Fotos zeigen dieselben Buchungen.
 * Je Buchung (Datum, Betrag, Art, Name) zählt die höchste Anzahl in einem einzelnen Foto.
 */
export function mergeShots(lists) {
  const best = new Map();
  for (const list of lists) {
    const counts = new Map();
    for (const b of list) {
      const key = [b.date, b.amount, b.type, norm(b.counterparty).slice(0, 12)].join("|");
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      const known = best.get(key) || [];
      if (known.length < n) known.push(b);
      best.set(key, known);
    }
  }
  const out = [...best.values()].flat();
  // ältere zuerst, sonst Reihenfolge der Fotos
  return out.sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))).reverse();
}
