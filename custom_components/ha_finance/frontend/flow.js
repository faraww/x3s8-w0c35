// Geldfluss: Einnahmen -> Fixkosten / Variabel / Übrig -> Bereiche (Sankey-Bild, Jahr oder gewählter Monat).
import { computed, onBeforeUnmount, onMounted, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS, MONTHS_LONG, dateLabel, displayName, euro, euro0, percent, remember, txKey, txTitle as bookingTitle } from "./format.js";

const NODE_W = 10;
const GAP = 8; // Abstand zwischen Knoten einer Spalte
const ROW = 30; // Mindesthöhe je Knoten in der höchsten Spalte
const SLOT = 30; // Mindestplatz je Knoten (zwei Zeilen Beschriftung)
const MAX_SOURCES = 4;
const MAX_CATS = 7;
const VARIABLE_KINDS = ["variable", "cash"];

function fold(list, max, restName, restColor, restId = "rest") {
  const sorted = list.filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= max) return sorted;
  const rest = sorted.slice(max - 1);
  return [
    ...sorted.slice(0, max - 1),
    { id: restId, ids: rest.map((r) => r.id), name: `${restName} (${rest.length})`, color: restColor, value: rest.reduce((x, r) => x + r.value, 0),
      fixed: rest.reduce((x, r) => x + (r.fixed || 0), 0), variable: rest.reduce((x, r) => x + (r.variable || 0), 0) },
  ];
}

function ribbon(x0, y0, x1, y1, h) {
  const xm = (x0 + x1) / 2;
  return `M${x0},${y0}C${xm},${y0} ${xm},${y1} ${x1},${y1}L${x1},${y1 + h}C${xm},${y1 + h} ${xm},${y0 + h} ${x0},${y0 + h}Z`;
}

export const FlowCard = {
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const a = computed(() => s.analysis);
    const m = computed(() => s.month);
    const box = ref(null);
    const width = ref(800);
    let observer = null;
    onMounted(() => {
      observer = new ResizeObserver((e) => {
        const w = Math.round(e[0].contentRect.width);
        if (w > 0) width.value = w;
      });
      if (box.value) observer.observe(box.value);
    });
    onBeforeUnmount(() => observer && observer.disconnect());
    const pick = (months, total) => (m.value ? months[m.value - 1] || 0 : total);

    // Posten und Bereiche zählen getrennt: ohne Vorsatz träfe die ID eines Gehalts auch einen Bereich
    const incomeId = (id) => (id === "other" ? id : `in-${id}`);
    const model = computed(() => {
      if (!a.value) return null;
      // Bereiche mit fix/variabel-Anteil im Zeitraum
      const cats = (a.value.categories || []).map((c) => {
        let fixed = 0;
        for (const it of c.items) if (!VARIABLE_KINDS.includes(it.kind)) fixed += pick(it.months, it.total);
        const value = pick(c.months, c.total);
        return { id: c.id, name: c.name, color: c.color, value, fixed: Math.min(fixed, value), variable: Math.max(0, value - fixed) };
      });
      const right = fold(cats, MAX_CATS, "Übrige", null, "rest-cats");
      const fixed = right.reduce((x, c) => x + c.fixed, 0);
      const variable = right.reduce((x, c) => x + c.variable, 0);
      const expenses = fixed + variable;
      const sum = (arr) => (arr || []).reduce((x, v) => x + v, 0);
      const pickArr = (arr) => (m.value ? (arr || [])[m.value - 1] || 0 : sum(arr));
      const acc = s.account; // Kontofilter: Umbuchungen von/zu anderen Konten zählen mit
      // Bereiche außerhalb der Auswertung (Anlagen, Sparen): nur der Saldo zählt (Kauf und Verkauf heben sich auf)
      const outside = (a.value.outside?.categories || []).map((c) => {
        const cat = s.category(c.id);
        return { id: "o-" + c.id, name: cat?.name || "Ohne Bereich", net: pickArr(c.months) - pickArr(c.income_months) };
      }).filter((c) => Math.abs(c.net) >= 100);
      const transfers = (a.value.transfers || []).map((tr) => ({ ...tr, value: pickArr(tr.months) })).filter((tr) => tr.value > 0);
      const tin = transfers.filter((tr) => tr.to === acc);
      const tout = transfers.filter((tr) => tr.from === acc);
      const group = (list, key, prefix) => {
        const out = new Map();
        // Ausgleich eigener Konten (z. B. Kreditkartenabrechnung) trägt den Namen des Bereichs
        for (const tr of list) {
          const id = tr[key] ?? tr.id;
          const name = tr[key] == null && tr.label ? tr.label : `${prefix === "tin" ? "Umbuchung von" : "Umbuchung an"} ${s.accountName(tr[key])}`;
          const cur = out.get(id) || { id: `${prefix}-${id}`, name, value: 0 };
          cur.value += tr.value;
          out.set(id, cur);
        }
        return [...out.values()];
      };
      const sources = fold([
        ...(a.value.incomes || []).map((r) => ({ id: incomeId(r.id), name: r.name, value: pick(r.months, r.total) })),
        ...group(tin, "from", "tin"),
        ...outside.filter((c) => c.net < 0).map((c) => ({ id: c.id, name: `aus ${c.name}`, value: -c.net })),
      ], MAX_SOURCES, "Weitere", null);
      const income = sources.reduce((x, r) => x + r.value, 0);
      if (expenses <= 0 && income <= 0) return null;
      // Was nach den Ausgaben bleibt, fließt weiter: in Anlagen/Sparen (Saldo), per Umbuchung an andere Konten, Rest bleibt
      const onward = [
        ...outside.filter((c) => c.net > 0).map((c) => ({ id: c.id, name: c.name, value: c.net, color: "var(--haf-good)", sink: true })),
        ...group(tout, "to", "tout").map((x) => ({ ...x, color: "color-mix(in srgb, var(--haf-text2) 70%, var(--haf-card))", sink: true })),
      ];
      const onwardSum = onward.reduce((x, n) => x + n.value, 0);
      const rest = income - expenses - onwardSum; // bleibt wirklich übrig
      const left = sources.map((r, i) => ({ ...r, color: `color-mix(in srgb, var(--haf-good) ${100 - i * 15}%, var(--haf-card))` }));
      if (rest < 0) left.push({ id: "deficit", name: "Fehlbetrag", value: -rest, color: "var(--haf-critical)" });
      const mid = [
        { id: "fixed", name: "Fixkosten", value: fixed, color: "color-mix(in srgb, var(--haf-accent) 90%, var(--haf-card))" },
        { id: "variable", name: "Variabel", value: variable, color: "color-mix(in srgb, var(--haf-accent) 55%, var(--haf-card))" },
      ].filter((n) => n.value > 0);
      const midRest = onwardSum + Math.max(0, rest);
      if (midRest > 0) mid.push({ id: "saved", name: onwardSum > 0 ? "Weiter & übrig" : "Übrig", value: midRest, color: "var(--haf-good)" });
      const sinks = [...onward];
      if (rest > 0) {
        // Rest bleibt auf den Konten: mit Kontofilter auf diesem Konto, sonst nach positivem Saldo der Konten verteilt
        // (Saldo je Konto: Einnahmen + Umbuchungen − Ausgaben; etwa Privatkonten, deren Ausgaben nicht erfasst sind)
        const shade = (i) => `color-mix(in srgb, var(--haf-good) ${70 - i * 12}%, var(--haf-card))`;
        const accs = acc != null ? [] : (a.value.accounts || []).filter((x) => x.balance > 0.5);
        const pos = accs.reduce((x, r) => x + r.balance, 0);
        if (acc != null) {
          sinks.push({ id: "s-acc-" + acc, name: `bleibt auf ${s.accountName(acc)}`, value: rest, color: shade(0), sink: true });
        } else if (pos > 0) {
          const list = accs.sort((x, y) => y.balance - x.balance).map((r, i) => ({
            id: "s-acc-" + r.id, name: `bleibt auf ${r.name}`, value: (rest * r.balance) / pos, color: shade(i), sink: true,
          }));
          sinks.push(...list.slice(0, 3));
          if (list.length > 3) sinks.push({ id: "s-acc-rest", name: "bleibt auf weiteren Konten", value: list.slice(3).reduce((x, r) => x + r.value, 0), color: shade(3), sink: true });
        } else {
          sinks.push({ id: "s-open", name: "bleibt übrig", value: rest, color: "color-mix(in srgb, var(--haf-good) 40%, var(--haf-card))", sink: true });
        }
      }
      return { left, mid, right: [...right, ...sinks], sinks, income, expenses, rest, onwardSum };
    });

    const layout = computed(() => {
      const md = model.value;
      if (!md) return null;
      const W = width.value;
      const narrow = W < 560;
      const labelL = narrow ? 0 : Math.min(150, W * 0.2);
      const labelR = Math.min(narrow ? 120 : 170, W * 0.32);
      const total = Math.max(md.income, md.expenses);
      const maxNodes = Math.max(md.left.length, md.mid.length, md.right.length);
      const H0 = Math.max(200, maxNodes * ROW + (maxNodes - 1) * GAP);
      const colX = [labelL, (W - labelR) / 2 + (narrow ? 0 : labelL / 2) - NODE_W / 2, W - labelR - NODE_W];
      // gemeinsamer Maßstab für alle Spalten (gleiche Bandbreite links und rechts), Spalten senkrecht mittig.
      // Jeder Knoten bekommt mindestens SLOT Platz, damit sich die Beschriftungen nicht überdecken.
      const usable = H0 - (maxNodes - 1) * GAP;
      const px = (v) => (v / total) * usable;
      const colH = (nodes) => nodes.reduce((x, n) => x + Math.max(SLOT, px(n.value)), 0) + (nodes.length - 1) * GAP;
      const H = Math.max(H0, colH(md.left), colH(md.mid), colH(md.right));
      const place = (nodes, x) => {
        let y = (H - colH(nodes)) / 2;
        return nodes.map((n) => {
          const h = Math.max(2, px(n.value));
          const slot = Math.max(SLOT, h);
          const top = y + (slot - h) / 2;
          const node = { ...n, x, y: top, h, inY: top, outY: top };
          y += slot + GAP;
          return node;
        });
      };
      const L = place(md.left, colX[0]);
      const M = place(md.mid, colX[1]);
      const R = place(md.right, colX[2]);
      const links = [];
      // links -> Mitte: jede Quelle anteilig auf Fixkosten, Variabel, Übrig
      const midSum = M.reduce((x, n) => x + n.value, 0) || 1;
      for (const src of L) {
        for (const dst of M) {
          const v = (src.value * dst.value) / midSum;
          const h = px(v);
          links.push({ key: `${src.id}-${dst.id}`, from: src.id, to: dst.id, value: v, stage: 1,
            geo: [src.x + NODE_W, src.outY, dst.x, dst.inY, h], color: src.color });
          src.outY += h;
          dst.inY += h;
        }
      }
      // Mitte -> Bereiche: Fixkosten oben, Variabel darunter; Übrig -> Sparen bzw. Konten
      const midById = Object.fromEntries(M.map((n) => [n.id, n]));
      if (midById.saved) {
        for (const dst of R.filter((n) => n.sink)) {
          const h = px(dst.value);
          links.push({ key: `saved-${dst.id}`, from: "saved", to: dst.id, value: dst.value, stage: 2,
            geo: [midById.saved.x + NODE_W, midById.saved.outY, dst.x, dst.inY, h], color: dst.color });
          midById.saved.outY += h;
          dst.inY += h;
        }
      }
      for (const part of ["fixed", "variable"]) {
        const src = midById[part];
        if (!src) continue;
        for (const dst of R.filter((n) => !n.sink)) {
          const v = dst[part];
          if (!(v > 0)) continue;
          const h = px(v);
          links.push({ key: `${part}-${dst.id}`, from: part, to: dst.id, value: v, stage: 2,
            geo: [src.x + NODE_W, src.outY, dst.x, dst.inY, h], color: dst.color || "var(--haf-neutral)" });
          src.outY += h;
          dst.inY += h;
        }
      }
      for (const l of links) l.path = ribbon(...l.geo);
      return { W, H: H + 2, L, M, R, links, narrow, labelL };
    });

    const nodeName = (id) => {
      const md = model.value;
      return [...md.left, ...md.mid, ...md.right].find((n) => n.id === id)?.name || "";
    };
    // Antippen eines Knotens oder Stroms verfolgt das Geld durch das ganze Bild: Ströme davor und danach werden
    // anteilig hervorgehoben (Breite = der Teil, der zum gewählten Element gehört), darunter steht die Aufteilung.
    // sel = { kind: 'node' | 'link', id }
    const sel = ref(null);
    const choose = (kind, id) => {
      sel.value = sel.value && sel.value.kind === kind && sel.value.id === id ? null : { kind, id };
    };
    const trace = computed(() => {
      const lay = layout.value;
      if (!lay || !sel.value) return null;
      const { kind, id } = sel.value;
      const midVal = Object.fromEntries(lay.M.map((n) => [n.id, n.value || 1]));
      const w = new Map(); // Strom -> Anteil 0..1
      const s1 = lay.links.filter((l) => l.stage === 1);
      const s2 = lay.links.filter((l) => l.stage === 2);
      const through = {}; // Anteil je Mittelknoten, der zur Auswahl gehört (für die Ströme der anderen Seite)
      let title = "";
      if (kind === "link") {
        const l = lay.links.find((x) => x.key === id);
        if (!l) return null;
        w.set(l.key, 1);
        const midId = l.stage === 1 ? l.to : l.from;
        through[midId] = l.value / midVal[midId];
        for (const x of l.stage === 1 ? s2 : s1) if ((l.stage === 1 ? x.from : x.to) === midId) w.set(x.key, through[midId]);
        title = `${nodeName(l.from)} → ${nodeName(l.to)}`;
      } else if (lay.M.some((n) => n.id === id)) {
        for (const x of lay.links) if (x.from === id || x.to === id) w.set(x.key, 1);
        title = nodeName(id);
      } else {
        const left = lay.L.some((n) => n.id === id);
        for (const x of left ? s1 : s2) {
          if ((left ? x.from : x.to) !== id) continue;
          w.set(x.key, 1);
          const midId = left ? x.to : x.from;
          through[midId] = (through[midId] || 0) + x.value / midVal[midId];
        }
        for (const x of left ? s2 : s1) {
          const midId = left ? x.from : x.to;
          if (through[midId]) w.set(x.key, Math.min(1, through[midId]));
        }
        title = nodeName(id);
      }
      const hot = lay.links.filter((l) => w.has(l.key)).map((l) => {
        const f = w.get(l.key);
        const [x0, y0, x1, y1, h] = l.geo;
        return { ...l, f, part: l.value * f, hotPath: ribbon(x0, y0, x1, y1, Math.max(1, h * f)) };
      });
      const nodes = new Set(hot.flatMap((l) => [l.from, l.to]));
      // Aufteilung: woher (linke Spalte) und wohin (rechte Spalte) der gewählte Teil geht
      const sum = (list, key) => {
        const out = new Map();
        for (const l of list) out.set(l[key], (out.get(l[key]) || 0) + l.part);
        return [...out].map(([nid, v]) => ({ id: String(nid), name: nodeName(nid), value: v })).sort((x, y) => y.value - x.value);
      };
      const isNode = (col) => kind === "node" && col.some((n) => n.id === id);
      const from = isNode(lay.L) ? [] : sum(hot.filter((l) => l.stage === 1), "from");
      const to = isNode(lay.R) ? [] : sum(hot.filter((l) => l.stage === 2), "to");
      const total = hot.filter((l) => l.stage === 2).reduce((x, l) => x + l.part, 0) || hot.reduce((x, l) => x + l.part, 0);
      return { title, hot, nodes, from, to, total };
    });
    // schmale Bildschirme: rechte Beschriftung kürzen ("bleibt auf" fällt weg)
    const rLabel = (n) => {
      if (!layout.value?.narrow) return n.name;
      const t = n.name.replace(/^bleibt auf /, "→ ");
      return t.length > 17 ? t.slice(0, 16) + "…" : t;
    };
    const nodeDim = (nid) => !!trace.value && !trace.value.nodes.has(nid);
    const periodLabel = computed(() => (m.value ? `${MONTHS_LONG[m.value - 1]} ${a.value.year}` : String(a.value?.year)));
    const share = (v) => (model.value?.income ? percent(v / model.value.income) : "");

    // Buchungen hinter der Auswahl (zum Ausklappen unter dem Bild). Ein Strom zeigt die Buchungen seines Ziels
    // (rechte Seite, bei Bereichen nur fix bzw. variabel) bzw. seiner Quelle (linke Seite).
    const txOpen = ref(false);
    let txStamp = 0;
    const txLimit = ref(30);
    const txCache = ref({ key: null, rows: null, loading: false, error: null });
    // nach dem Speichern oder Filterwechsel neu laden; die alte Liste bleibt so lange stehen
    watch(() => s.analysis, () => {
      txCache.value = { ...txCache.value, key: null, loading: false };
      if (sel.value && txOpen.value) loadTx();
    });
    watch(sel, () => { txLimit.value = 30; group.value = null; });
    const loadTx = async () => {
      const key = String(a.value?.year);
      if (txCache.value.key === key && (txCache.value.rows || txCache.value.loading)) return;
      const stamp = (txStamp += 1); // nur die jüngste Anfrage zählt
      txCache.value = { key, stamp, year: key, rows: txCache.value.year === key ? txCache.value.rows : null, loading: true, error: null };
      try {
        const rows = await s.call("transactions", { year: a.value.year, parts: true });
        if (txCache.value.stamp === stamp) txCache.value = { key, year: key, rows, loading: false, error: null };
      } catch (err) {
        if (txCache.value.stamp === stamp) txCache.value = { key: null, rows: null, loading: false, error: String(err?.message || err) };
      }
    };
    const toggleTx = () => { txOpen.value = !txOpen.value; if (txOpen.value) loadTx(); };
    // Antippen eines Stroms oder Elements zeigt die Buchungen darunter gleich mit (zuklappbar)
    watch(sel, (v) => { if (v) { txOpen.value = true; loadTx(); } });

    const target = computed(() => {
      const lay = layout.value;
      if (!lay || !sel.value) return null;
      const { kind, id } = sel.value;
      if (kind === "link") {
        const l = lay.links.find((x) => x.key === id);
        if (!l) return null;
        return l.stage === 1 ? { id: l.from, part: null, share: true } : { id: l.to, part: l.from === "saved" ? null : l.from };
      }
      if (["fixed", "variable"].includes(id)) return { id: null, part: id };
      return { id, part: null };
    });
    const VARIABLE = new Set(VARIABLE_KINDS);
    const bookings = computed(() => {
      const t = target.value;
      if (!t || !txOpen.value) return null;
      const md = model.value;
      if (t.id === "saved" || t.id === "deficit" || (typeof t.id === "string" && (t.id.startsWith("s-acc") || t.id === "s-open"))) {
        return { note: "Dazu gibt es keine eigenen Buchungen: Das ist der Rest aus Zufluss minus Ausgaben und Umbuchungen." };
      }
      const year = a.value.year;
      const inPeriod = (monthIndex) => !m.value || monthIndex === m.value - 1;
      // Umbuchungen gibt es nur als Posten (Plan bzw. nachgetragene Monatswerte), nicht als Buchung
      const tr = typeof t.id === "string" && t.id.match(/^t(in|out)-(.+)$/);
      if (tr && !tr[2].startsWith("c")) {
        const other = tr[2] === "null" ? null : Number(tr[2]);
        const rows = [];
        for (const x of a.value.transfers || []) {
          if ((tr[1] === "in" ? x.from : x.to) !== other || (tr[1] === "in" ? x.to : x.from) !== s.account) continue;
          x.months.forEach((v, i) => { if (v && inPeriod(i)) rows.push({ id: `${x.id}-${i}`, date: `${year}-${String(i + 1).padStart(2, "0")}-01`, amount: v, type: tr[1] === "in" ? "income" : "expense", plan: true, title: x.name }); });
        }
        return { rows: rows.reverse(), plan: true };
      }
      if (!txCache.value.rows) return { loading: txCache.value.loading, error: txCache.value.error };
      const items = new Map((s.data?.items || []).map((i) => [i.id, i]));
      const excluded = new Set((s.data?.categories || []).filter((c) => c.excluded).map((c) => c.id));
      const hideCats = new Set(s.hideCats || []);
      const hideItems = new Set(s.hideItems || []);
      const ids = (nid) => [...md.left, ...md.right].find((n) => n.id === nid)?.ids || [nid];
      const incomeIds = new Set((a.value.incomes || []).map((r) => incomeId(r.id)));
      const catIds = new Set((a.value.categories || []).map((c) => c.id));
      const matchers = [];
      const add = (nid) => {
        if (incomeIds.has(nid) && nid !== "other") matchers.push((x) => x.type === "income" && incomeId(x.item_id) === nid);
        else if (nid === "other") matchers.push((x) => x.type === "income" && !(items.get(x.item_id)?.type === "income") && !excluded.has(x.category_id));
        else if (typeof nid === "number" && catIds.has(nid)) {
          matchers.push((x) => {
            if (x.type !== "expense" || x.category_id !== nid) return false;
            if (!t.part) return true;
            const variable = !x.item_id || VARIABLE.has(items.get(x.item_id)?.kind);
            return t.part === "variable" ? variable : !variable;
          });
        } else if (typeof nid === "string") {
          const cm = nid.match(/^(?:o-|tin-c|tout-c)(\d+)$/);
          if (cm) matchers.push((x) => x.category_id === Number(cm[1]));
        }
      };
      if (t.id == null) {
        for (const c of a.value.categories || []) add(c.id);
      } else for (const nid of ids(t.id)) add(nid);
      if (!matchers.length) return { rows: [] };
      const personOf = (x) => (x.item_id && items.has(x.item_id) ? items.get(x.item_id).person_id : x.person_id);
      const rows = txCache.value.rows.filter((x) => {
        if (m.value && Number(x.date.slice(5, 7)) !== m.value) return false;
        if (s.account != null && !s.inAccount(x.account_id, s.account)) return false;
        if (s.person != null) {
          const p = personOf(x);
          if (s.person === "family" ? p != null : p !== s.person) return false;
        }
        if (hideCats.has(x.category_id) || hideItems.has(x.item_id)) return false;
        return matchers.some((f) => f(x));
      });
      const cardNote = tr && s.cardsOf(s.account).length
        ? "Gezeigt sind die ganzen Kartenabrechnungen. Im Bild steht nur der Teil, zu dem keine Kartenumsätze erfasst sind. Fehlende Umsätze kannst du unter Ausgaben importieren." : "";
      return { rows, hint: cardNote };
    });
    // Aufschlüsselung der Auswahl: wohin genau (Posten, Empfänger, Konto bzw. Karte); Antippen filtert die Liste
    const groupBy = remember("haf-flow-group", "item"); // item | merchant | account
    const group = ref(null);
    const GROUPS = { item: "Posten", merchant: "Empfänger", account: "Konto" };
    const groupKey = (r) => {
      if (groupBy.value === "account") return String(r.account_id);
      if (groupBy.value === "merchant") return (r.merchant || r.counterparty || "").toLowerCase() || "-";
      return r.item_id ? `i${r.item_id}` : `c${r.category_id}`;
    };
    const groupName = (r) => {
      if (groupBy.value === "account") return r.account_id == null ? "Ohne Konto" : s.accountName(r.account_id);
      if (groupBy.value === "merchant") return r.merchant || r.counterparty || "Ohne Empfänger";
      return r.item_id ? displayName(itemLabel(r.item_id)) : `${s.category(r.category_id)?.name || "Ohne Bereich"} (Einzelausgaben)`;
    };
    const breakdown = computed(() => {
      const b = bookings.value;
      if (!b?.rows?.length || b.plan) return null;
      const map = new Map();
      for (const r of b.rows) {
        const k = groupKey(r);
        const g = map.get(k) || { key: k, name: groupName(r), value: 0, count: 0, color: s.category(r.category_id)?.color || "var(--haf-neutral)" };
        g.value += r.amount;
        g.count += 1;
        map.set(k, g);
      }
      const list = [...map.values()].sort((x, y) => y.value - x.value);
      const max = Math.max(1, ...list.map((g) => Math.abs(g.value)));
      return list.map((g) => ({ ...g, width: `${(100 * Math.abs(g.value)) / max}%`, share: bookingSum.value > 0 && g.value > 0 ? percent(g.value / bookingSum.value) : "" }));
    });
    const allGroups = ref(false);
    watch(groupBy, () => { group.value = null; allGroups.value = false; });
    watch(breakdown, (list) => { if (group.value && !(list || []).some((g) => g.key === group.value)) group.value = null; });
    const shownRows = computed(() => (bookings.value?.rows || []).filter((r) => !group.value || groupKey(r) === group.value));
    // Kontofilter mit Karten: Ausgaben je Konto und Karte unter der Überschrift
    const accountParts = computed(() => (a.value?.account_parts || []).map((p) => ({ ...p, value: pick(p.months, p.total) })));
    const bookingSum = computed(() => (bookings.value?.rows || []).reduce((x, r) => x + r.amount, 0));
    const itemLabel = (id) => (s.data?.items || []).find((i) => i.id === id)?.name || "";
    const txTitle = (r) => r.title || bookingTitle(r, itemLabel(r.item_id));
    const txSub = (r) => r.plan ? "Umbuchung (Plan bzw. nachgetragen)" : [r.counterparty && r.counterparty !== txTitle(r) ? r.counterparty : "",
      r.item_id ? itemLabel(r.item_id) : s.category(r.category_id)?.name || "Einzelbuchung", s.accountName(r.account_id),
      r.part ? `Teil von ${euro(r.full_amount)}` : ""].filter(Boolean).join(" · ");
    return { s, box, a, m, model, layout, sel, choose, trace, nodeDim, rLabel, nodeName, periodLabel, share, euro0, euro, NODE_W,
      MONTHS, txOpen, toggleTx, bookings, bookingSum, txLimit, txTitle, txSub, txKey, dateLabel, target,
      groupBy, group, GROUPS, breakdown, allGroups, shownRows, accountParts };
  },
  template: `
  <section v-if="model" class="haf-card flow-card">
    <header><h2>Wohin das Geld geht <span class="muted count">{{ periodLabel }}</span></h2>
      <span class="muted small">{{ s.account != null ? 'Zufluss' : 'Einnahmen' }} {{ euro0(model.income) }} · Ausgaben {{ euro0(model.expenses) }}
        <template v-if="model.onwardSum"> · weiter {{ euro0(model.onwardSum) }}</template> ·
        <b :class="model.rest < 0 ? 'negative' : 'income'">{{ model.rest < 0 ? 'Fehlbetrag' : 'übrig' }} {{ euro0(Math.abs(model.rest)) }}</b></span>
    </header>
    <div v-if="accountParts.length" class="flow-accounts">
      <button v-for="(p, i) in accountParts" :key="p.id" class="chip" @click="s.account = p.id" :disabled="i === 0" :title="i === 0 ? '' : 'nur diese Karte ansehen'">{{ i === 0 ? 'direkt vom Konto' : p.name }} <b>{{ euro0(p.value) }}</b></button>
    </div>
    <div class="flow" ref="box">
      <svg v-if="layout" :viewBox="'0 0 ' + layout.W + ' ' + layout.H" :width="layout.W" :height="layout.H" role="img"
           aria-label="Geldfluss von den Einnahmen zu den Bereichen">
        <rect x="0" y="0" :width="layout.W" :height="layout.H" fill="transparent" @click="sel = null" />
        <path v-for="l in layout.links" :key="l.key" :d="l.path" :fill="l.color" class="ribbon" :class="{ dim: !!trace }" @click="choose('link', l.key)">
          <title>{{ nodeName(l.from) }} → {{ nodeName(l.to) }}: {{ euro0(l.value) }}</title></path>
        <path v-for="l in trace ? trace.hot : []" :key="'h' + l.key" :d="l.hotPath" :fill="l.color" class="ribbon hot" @click="choose('link', l.key)">
          <title>{{ nodeName(l.from) }} → {{ nodeName(l.to) }}: {{ euro0(l.part) }}</title></path>
        <g v-for="n in [...layout.L, ...layout.M, ...layout.R]" :key="n.id + n.x" @click="choose('node', n.id)" class="node" :class="{ dim: nodeDim(n.id), on: sel && sel.kind === 'node' && sel.id === n.id }">
          <rect :x="n.x" :y="n.y" :width="NODE_W" :height="n.h" rx="3" :fill="n.color || 'var(--haf-neutral)'" />
          <rect :x="n.x - 4" :y="n.y" :width="NODE_W + 8" :height="Math.max(n.h, 16)" fill="transparent" />
        </g>
        <g class="labels">
          <text v-for="n in layout.L" :key="'l' + n.id" :class="{ dim: nodeDim(n.id) }" :x="layout.narrow ? n.x + NODE_W + 6 : n.x - 8" :y="n.y + n.h / 2"
                :text-anchor="layout.narrow ? 'start' : 'end'" dominant-baseline="middle">
            <tspan class="f-name">{{ n.name }}</tspan><tspan :x="layout.narrow ? n.x + NODE_W + 6 : n.x - 8" dy="1.2em" class="f-val">{{ euro0(n.value) }}</tspan></text>
          <text v-for="n in layout.M" :key="'m' + n.id" :x="n.x + NODE_W + 6" :y="n.y + n.h / 2" dominant-baseline="middle" class="f-mid" :class="{ dim: nodeDim(n.id) }">
            <tspan class="f-name">{{ n.name }}</tspan><tspan :x="n.x + NODE_W + 6" dy="1.2em" class="f-val">{{ euro0(n.value) }} · {{ share(n.value) }}</tspan></text>
          <text v-for="n in layout.R" :key="'r' + n.id" :class="{ dim: nodeDim(n.id) }" :x="n.x + NODE_W + 8" :y="n.y + n.h / 2" dominant-baseline="middle">
            <tspan class="f-name">{{ rLabel(n) }}</tspan><tspan :x="n.x + NODE_W + 8" dy="1.2em" class="f-val">{{ euro0(n.value) }}</tspan></text>
        </g>
      </svg>
    </div>
    <div v-if="trace" class="flow-trace">
      <div class="ft-head"><b>{{ trace.title }}</b><span class="num strong">{{ euro0(trace.total) }}</span>
        <button class="btn text small-btn" @click="sel = null">Auswahl aufheben</button></div>
      <div v-if="trace.from.length" class="ft-row"><span class="muted">kommt von</span>
        <span v-for="r in trace.from" :key="'f' + r.id" class="chip">{{ r.name }} <b>{{ euro0(r.value) }}</b></span></div>
      <div v-if="trace.to.length" class="ft-row"><span class="muted">geht an</span>
        <span v-for="r in trace.to" :key="'t' + r.id" class="chip">{{ r.name }} <b>{{ euro0(r.value) }}</b></span></div>
      <button class="ft-tx-toggle" :aria-expanded="txOpen" @click="toggleTx">
        <ha-icon :icon="txOpen ? 'mdi:chevron-up' : 'mdi:chevron-down'"></ha-icon>
        <span>Buchungen {{ txOpen ? 'ausblenden' : 'anzeigen' }}</span>
        <span v-if="txOpen && bookings && bookings.rows" class="muted">{{ bookings.rows.length }} · {{ euro(bookingSum) }}</span>
      </button>
      <div v-if="txOpen" class="cat-tx ft-tx">
        <p v-if="bookings && bookings.note" class="muted small">{{ bookings.note }}</p>
        <p v-else-if="bookings && bookings.loading" class="muted small">Buchungen werden geladen …</p>
        <p v-else-if="bookings && bookings.error" class="muted small">Buchungen konnten nicht geladen werden: {{ bookings.error }}</p>
        <template v-else-if="bookings && bookings.rows">
          <p v-if="bookings.hint" class="muted small">{{ bookings.hint }}</p>
          <div v-if="breakdown" class="ft-groups">
            <div class="row"><span class="muted small">Aufgeschlüsselt nach</span>
              <div class="seg small"><button v-for="(label, k) in GROUPS" :key="k" :class="{ on: groupBy === k }" :aria-pressed="groupBy === k" @click="groupBy = k">{{ label }}</button></div></div>
            <button v-for="g in breakdown.slice(0, allGroups ? 200 : 6)" :key="g.key" class="ft-group" :class="{ on: group === g.key, off: group && group !== g.key }" :aria-pressed="group === g.key" @click="group = group === g.key ? null : g.key; txLimit = 30">
              <span class="ft-g-name">{{ g.name }} <span class="muted small">{{ g.count }}×</span></span>
              <span class="num muted small">{{ g.share }}</span><span class="num strong">{{ euro(g.value) }}</span>
              <span class="ft-g-bar"><span :style="{ width: g.width, background: g.color }"></span></span>
            </button>
            <button v-if="breakdown.length > 6" class="btn text small-btn" @click="allGroups = !allGroups">{{ allGroups ? 'weniger anzeigen' : 'alle ' + breakdown.length + ' anzeigen' }}</button>
          </div>
          <p v-if="target && target.share" class="muted small">Der Strom ist der Anteil dieser Quelle, der hierher fließt. Gezeigt sind alle Buchungen der Quelle.</p>
          <component :is="r.plan ? 'div' : 'button'" v-for="r in shownRows.slice(0, txLimit)" :key="txKey(r)" class="cat-tx-row" @click="r.plan || s.openTx(r.id)">
            <span class="muted">{{ r.plan ? MONTHS[Number(r.date.slice(5, 7)) - 1] : dateLabel(r.date).slice(0, 6) }}</span>
            <span class="tx-main"><span class="tx-title">{{ txTitle(r) }}</span><span class="tx-sub">{{ txSub(r) }}</span></span>
            <span class="num strong" :class="{ income: r.type === 'income' || r.amount < 0 }">{{ euro(r.amount) }}</span>
            <ha-icon v-if="!r.plan" class="row-edit" icon="mdi:pencil-outline" title="Bearbeiten oder aufteilen"></ha-icon><span v-else></span>
          </component>
          <button v-if="shownRows.length > txLimit" class="btn text" @click="txLimit += 50">weitere {{ Math.min(50, shownRows.length - txLimit) }} von {{ shownRows.length - txLimit }} anzeigen</button>
          <p v-if="!bookings.rows.length" class="muted small">Keine Buchungen {{ m ? 'in diesem Monat' : 'in diesem Jahr' }}. Der Wert stammt dann aus Plan oder Prognose.</p>
        </template>
      </div>
    </div>
    <p class="muted small flow-hint">Breite = Betrag. Antippen eines Stroms oder Elements verfolgt das Geld bis zum Ende.<template v-if="model.sinks.some((x) => x.id.startsWith('s-acc'))"> „Bleibt auf …“: Geld, das auf dem Konto ankommt (Einnahmen, Umbuchungen), aber dort nicht als Ausgabe erfasst ist, z. B. weil Ausgaben vom Privatkonto fehlen. Ob das stimmt, zeigt „Kontostand abgleichen“ darunter.</template><template v-if="!m && a.elapsed_months < 12 && a.basis !== 'actual'"> Restliche Monate erwartet.</template></p>
  </section>`,
};
