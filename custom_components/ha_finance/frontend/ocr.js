// Texterkennung für Bildschirmfotos von Kontoumsätzen. Läuft im Browser (Tesseract, WebAssembly);
// die Bilder verlassen das Gerät nicht. Dateien unter ../ocr/ (frontend.py liefert sie aus).
import { groupRows, mergeShots, parseRows } from "./ocr-parse.js";

const OCR_VERSION = "7.0.0-p6.5.438"; // Cache-Schlüssel der Dateien in ../ocr/ (Tesseract, pdf.js)
const base = new URL("../ocr/", import.meta.url).href;
const file = (name) => `${base}${name}?v=${OCR_VERSION}`;

let workerPromise = null;

async function getWorker(progress) {
  if (!workerPromise) {
    workerPromise = (async () => {
      const mod = await import(file("tesseract.esm.min.js"));
      const Tesseract = mod.default || mod;
      const worker = await Tesseract.createWorker("deu", 1, {
        workerPath: file("worker.min.js"),
        corePath: file("tesseract-core-simd-lstm.wasm.js"),
        langPath: base.replace(/\/$/, ""),
        gzip: true,
        cacheMethod: "write",
        logger: (m) => progress?.(m),
      });
      // verstreuter Text (11): App-Listen mit Symbolen, Spalten und Beträgen am rechten Rand
      await worker.setParameters({ tessedit_pageseg_mode: "11" });
      return worker;
    })().catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

async function loadImage(blob) {
  if (typeof createImageBitmap === "function") return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Bild vorbereiten: Graustufen, dunkle Darstellung umkehren, kleine Bilder vergrößern. */
function prepare(img) {
  if (img instanceof HTMLCanvasElement) return prepareCanvas(img);

  const scale = img.width < 900 ? 2 : 1;
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0, w, h);
  return prepareCanvas(canvas);
}

function prepareCanvas(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const original = ctx.getImageData(0, 0, w, h);
  const out = ctx.createImageData(w, h);
  const src = original.data;
  const dst = out.data;
  let sum = 0;
  for (let i = 0; i < src.length; i += 16) sum += 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
  const dark = sum / (src.length / 16) < 110;
  for (let i = 0; i < src.length; i += 4) {
    let g = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
    if (dark) g = 255 - g;
    dst[i] = dst[i + 1] = dst[i + 2] = g;
    dst[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return { canvas, original, width: w, height: h };
}

/** Farbe eines Betrags: grün = Eingang, rot = Ausgang, sonst null. */
function colorReader({ original, width }) {
  const d = original.data;
  return (box) => {
    if (!box) return null;
    // Hintergrund: Ecke links oben des Betrags
    const at = (x, y) => (y * width + x) * 4;
    const bg = at(Math.max(0, box.x0 - 3), Math.max(0, box.y0 - 3));
    const bgL = d[bg] + d[bg + 1] + d[bg + 2];
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = box.y0; y < box.y1; y += 1) {
      for (let x = box.x0; x < box.x1; x += 1) {
        const i = at(x, y);
        if (Math.abs(d[i] + d[i + 1] + d[i + 2] - bgL) < 90) continue; // Hintergrund
        r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
      }
    }
    if (n < 8) return null;
    r /= n; g /= n; b /= n;
    if (g > r + 35 && g > b + 10) return "income";
    if (r > g + 50 && r > b + 30) return "expense";
    return null;
  };
}

/**
 * Bildschirmfotos lesen. Gibt {bookings, shots: [{name, count, error}]} zurück.
 * progress(text, anteil 0..1)
 */
export async function readScreenshots(files, { today, progress } = {}) {
  const say = (text, part) => progress?.(text, part);
  say("Texterkennung wird geladen …", 0);
  let current = 0;
  const worker = await getWorker((m) => {
    if (m.status === "recognizing text") say(`Bild ${current + 1} von ${files.length} wird gelesen …`, (current + m.progress) / files.length);
    else if (/load/.test(m.status || "")) say("Texterkennung wird geladen …", 0);
  });
  const lists = [];
  const shots = [];
  for (current = 0; current < files.length; current++) {
    const f = files[current];
    try {
      const img = await loadImage(f);
      const prep = prepare(img);
      const words = await recognize(worker, prep.canvas);
      const rows = groupRows(words);
      const list = parseRows(rows, { today, width: prep.width, colorOf: colorReader(prep) });
      lists.push(list);
      shots.push({ name: f.name, count: list.length });
    } catch (err) {
      shots.push({ name: f.name, count: 0, error: err?.message || String(err) });
    } finally {
      try { await task?.destroy(); } catch { /* egal */ }
    }
  }
  say("", 1);
  return { bookings: mergeShots(lists), shots };
}

async function recognize(worker, canvas) {
  const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
  const words = [];
  for (const block of data.blocks || []) for (const par of block.paragraphs) for (const line of par.lines) {
    for (const w of line.words) if (w.confidence > 5 || /^[+\-−–]$/.test(w.text)) words.push({ text: w.text, bbox: w.bbox });
  }
  return words;
}

let pdfPromise = null;
const getPdf = () => (pdfPromise ||= import(file("pdf.min.mjs")).then((pdfjs) => {
  pdfjs.GlobalWorkerOptions.workerSrc = file("pdf.worker.min.mjs");
  return pdfjs;
}).catch((err) => { pdfPromise = null; throw err; }));

const SCALE = 3; // PDF-Punkte -> Rechenpixel (Schwellen der Zeilenbildung passen dann wie bei Fotos)

/**
 * PDF-Kontoauszüge lesen: Text mit Position aus dem PDF; Seiten ohne Text (eingescannt) per Texterkennung.
 * Gibt {bookings, shots: [{name, count, pages, scanned, error}]} zurück.
 */
export async function readPdfs(files, { today, progress } = {}) {
  const say = (text, part) => progress?.(text, part);
  say("PDF wird geöffnet …", 0);
  const pdfjs = await getPdf();
  const lists = [];
  const shots = [];
  let worker = null;
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    let task = null;
    try {
      task = pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false });
      const doc = await task.promise;
      const words = [];
      let offset = 0;
      let scanned = 0;
      let width = 0;
      for (let p = 1; p <= doc.numPages; p++) {
        say(`${f.name}: Seite ${p} von ${doc.numPages} …`, (fi + (p - 1) / doc.numPages) / files.length);
        const page = await doc.getPage(p);
        const vp = page.getViewport({ scale: SCALE });
        width = Math.max(width, vp.width);
        const content = await page.getTextContent();
        const items = content.items.filter((it) => it.str && it.str.trim());
        if (items.map((it) => it.str).join("").length >= 40) {
          for (const it of items) {
            const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
            const hgt = Math.max(Math.hypot(it.transform[2], it.transform[3]), it.height || 0) * SCALE;
            const wid = (it.width || 0) * SCALE;
            words.push({ text: it.str.trim(), bbox: { x0: x, y0: y - hgt + offset, x1: x + wid, y1: y + offset } });
          }
        } else {
          // eingescannt: Seite zeichnen und lesen
          scanned++;
          if (!worker) worker = await getWorker((m) => { if (/load/.test(m.status || "")) say("Texterkennung wird geladen …", 0); });
          const canvas = document.createElement("canvas");
          const sv = page.getViewport({ scale: 2.5 });
          canvas.width = Math.round(sv.width);
          canvas.height = Math.round(sv.height);
          await page.render({ canvasContext: canvas.getContext("2d"), viewport: sv, canvas }).promise;
          const k = SCALE / 2.5;
          for (const w of await recognize(worker, prepare(canvas).canvas)) {
            words.push({ text: w.text, bbox: { x0: w.bbox.x0 * k, y0: w.bbox.y0 * k + offset, x1: w.bbox.x1 * k, y1: w.bbox.y1 * k + offset } });
          }
        }
        offset += vp.height + 200; // Abstand zwischen Seiten trennt die Einträge
        page.cleanup();
      }
      const list = parseRows(groupRows(words), { today, width, dense: true });
      lists.push(list);
      shots.push({ name: f.name, count: list.length, pages: doc.numPages, scanned, check: list.check || null });
    } catch (err) {
      shots.push({ name: f.name, count: 0, error: /password/i.test(err?.name || err?.message || "") ? "PDF ist mit Passwort geschützt" : err?.message || String(err) });
    } finally {
      try { await task?.destroy(); } catch { /* egal */ }
    }
  }
  say("", 1);
  return { bookings: mergeShots(lists), shots };
}

/** Prüfen, ob das Gerät die Texterkennung kann (WebAssembly mit SIMD). */
export function ocrSupported() {
  try {
    // kleinstes Modul mit SIMD-Anweisungen (wie wasm-feature-detect)
    const simd = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
    return typeof WebAssembly === "object" && WebAssembly.validate(simd);
  } catch (_e) {
    return false;
  }
}
