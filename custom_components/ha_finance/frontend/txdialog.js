// Fenster zu einer einzelnen Buchung: Zuordnung, Person, Notiz und Steuer ändern oder den Betrag auf mehrere
// Bereiche aufteilen. Geöffnet wird es von überall mit store.openTx(id).
import { computed, onMounted, reactive, ref } from "./vendor/vue.esm-browser.prod.js";
import { createTarget } from "./assign.js";
import { dateLabel, displayName, euro, parseEuro, plain, txTitle } from "./format.js";

const code = (x) => (x.item_id ? `i:${x.item_id}` : x.category_id ? `c:${x.category_id}` : "");
const decode = (value) => {
  const [kind, id] = String(value || "").split(":");
  return { item_id: kind === "i" ? Number(id) : null, category_id: kind === "c" ? Number(id) : null };
};
let nextKey = 1;

/** Auswahl Posten oder Bereich; Neues lässt sich direkt anlegen. */
const TargetSelect = {
  props: {
    store: { type: Object, required: true }, tx: { type: Object, required: true },
    modelValue: { type: String, default: "" }, amount: { type: Number, default: 0 },
  },
  emits: ["update:modelValue"],
  setup(props, { emit }) {
    const s = props.store;
    const income = computed(() => props.tx.type === "income");
    const used = computed(() => decode(props.modelValue).item_id);
    const groups = computed(() => (s.data?.categories || []).map((c) => ({
      id: c.id, name: c.name,
      items: (s.data?.items || []).filter((i) => (i.active || i.id === used.value) && i.type === "expense" && i.category_id === c.id),
    })));
    const incomeItems = computed(() => (s.data?.items || []).filter((i) => (i.active || i.id === used.value) && i.type === "income"));
    const creating = ref("");
    const busy = ref(false);
    const form = reactive({ name: "", category: "", newCategory: "" });
    const choose = (ev) => {
      const value = ev.target.value;
      if (value !== "new-item" && value !== "new-cat") {
        creating.value = "";
        emit("update:modelValue", value);
        return;
      }
      ev.target.value = props.modelValue;
      const now = decode(props.modelValue);
      const cat = now.category_id ?? (s.data?.items || []).find((i) => i.id === now.item_id)?.category_id;
      Object.assign(form, { name: "", category: cat ? String(cat) : "", newCategory: "" });
      creating.value = value;
    };
    const create = async () => {
      busy.value = true;
      try {
        const made = await createTarget(s, { ...form, onlyCategory: creating.value === "new-cat" }, { ...props.tx, amount: props.amount });
        await s.loadData();
        emit("update:modelValue", code(made));
        creating.value = "";
      } catch (err) {
        s.notify(err?.message || String(err));
      } finally {
        busy.value = false;
      }
    };
    const itemName = (it) => displayName(it.name) + (it.person_id != null ? ` · ${s.personName(it.person_id)}` : "");
    return { income, groups, incomeItems, creating, busy, form, choose, create, itemName };
  },
  template: `
  <div class="txd-target">
    <select :value="modelValue" @change="choose" aria-label="Kategorie">
      <template v-if="income">
        <option value="">Einnahme ohne Posten</option>
        <optgroup label="Einnahmen-Posten"><option v-for="it in incomeItems" :key="it.id" :value="'i:' + it.id">{{ itemName(it) }}</option></optgroup>
        <optgroup label="Gutschrift im Bereich (Erstattung, mindert Ausgaben)"><option v-for="g in groups" :key="g.id" :value="'c:' + g.id">{{ g.name }}</option></optgroup>
      </template>
      <template v-else>
        <option value="" disabled>Kategorie wählen …</option>
        <option value="new-item">＋ Neuer Posten …</option>
        <option value="new-cat">＋ Neuer Bereich …</option>
        <optgroup v-for="g in groups" :key="g.id" :label="g.name">
          <option :value="'c:' + g.id">{{ g.name }} (Einzelausgabe)</option>
          <option v-for="it in g.items" :key="it.id" :value="'i:' + it.id">{{ itemName(it) }}</option>
        </optgroup>
      </template>
    </select>
    <div v-if="creating" class="tx-new">
      <template v-if="creating === 'new-item'">
        <input v-model="form.name" placeholder="Name, z. B. Drogerie" aria-label="Name des Postens" @keydown.enter.prevent="create" />
        <select v-model="form.category" aria-label="Bereich"><option value="" disabled>Bereich …</option>
          <option v-for="g in groups" :key="g.id" :value="String(g.id)">{{ g.name }}</option></select>
      </template>
      <input v-else v-model="form.newCategory" placeholder="Name des Bereichs" aria-label="Name des Bereichs" @keydown.enter.prevent="create" />
      <button type="button" class="btn" :disabled="busy" @click="create">Anlegen</button>
      <button type="button" class="btn text" @click="creating = ''">Abbrechen</button>
    </div>
  </div>`,
};

export const TxDialog = {
  components: { TargetSelect },
  props: { store: { type: Object, required: true }, id: { type: Number, required: true } },
  setup(props) {
    const s = props.store;
    const tx = ref(null);
    const error = ref("");
    const busy = ref(false);
    const mode = ref("one"); // one | split
    const form = reactive({ target: "", person_id: null, note: "", tax: null, same: false, rule: true });
    const parts = ref([]); // der erste Teil bekommt immer den Rest
    const newPart = (p = {}) => ({ key: nextKey++, target: "", amount: "", person_id: form.person_id, note: "", ...p });
    // Gutschriften (negative Ausgaben) werden mit positiven Teilbeträgen eingegeben
    const sign = computed(() => (tx.value?.amount < 0 ? -1 : 1));

    onMounted(async () => {
      try {
        const t = await s.call("transaction", { id: props.id });
        Object.assign(form, { target: code(t), person_id: t.person_id, note: t.note || "", tax: t.tax ?? null });
        tx.value = t;
        if (t.documents?.length) loadPaperless();
        if (t.splits) {
          parts.value = t.splits.map((p) => newPart({ target: code(p), amount: plain(p.amount * sign.value), person_id: p.person_id, note: p.note }));
          mode.value = "split";
        }
      } catch (err) {
        error.value = err?.message || String(err);
      }
    });
    // Kontoauszug in Paperless öffnen (Adresse aus der HA-Integration, Anmeldung in Paperless)
    const paperlessUrl = ref("");
    const docUrl = (d) => `${paperlessUrl.value}/documents/${d.id}/details`;
    const loadPaperless = async () => {
      try {
        const { url } = await s.call("paperless_info");
        if (/^https?:\/\//i.test(url || "")) paperlessUrl.value = url;
      } catch (_e) { /* ohne Paperless: nur der Titel */ }
    };
    const close = () => { s.txOpen = null; };

    const setMode = (value) => {
      if (value === mode.value) return;
      if (value === "split" && !parts.value.length) parts.value = [newPart({ target: form.target }), newPart()];
      if (value === "one" && parts.value.length) form.target = parts.value[0].target || form.target;
      mode.value = value;
      error.value = "";
    };
    const cents = (p) => parseEuro(p.amount);
    const rest = computed(() => Math.abs(tx.value?.amount || 0) - parts.value.slice(1).reduce((x, p) => x + (cents(p) || 0), 0));
    const amountOf = (p, i) => (i === 0 ? rest.value : cents(p) || 0);
    const color = (target) => {
      const d = decode(target);
      const cat = d.category_id ?? (s.data?.items || []).find((i) => i.id === d.item_id)?.category_id;
      return s.category(cat)?.color || "var(--haf-neutral)";
    };
    const bar = computed(() => parts.value.map((p, i) => ({ key: p.key, value: Math.max(0, amountOf(p, i)), color: color(p.target) })));
    const addPart = () => parts.value.push(newPart());
    const removePart = (i) => {
      parts.value.splice(i, 1);
      if (parts.value.length < 2) {
        form.target = parts.value[0].target;
        parts.value = [];
        mode.value = "one";
      }
    };
    const counterparty = computed(() => (tx.value?.counterparty || "").trim());

    const check = () => {
      if (mode.value === "one") return tx.value.type === "income" || form.target ? "" : "Bitte eine Kategorie wählen";
      for (const [i, p] of parts.value.entries()) {
        if (!p.target) return `Teil ${i + 1}: Kategorie fehlt`;
        if (i > 0 && !cents(p)) return `Teil ${i + 1}: Betrag fehlt`;
      }
      if (rest.value <= 0) return `Die Teile dürfen zusammen nicht mehr als ${euro(Math.abs(tx.value.amount))} ergeben, für Teil 1 bleibt sonst nichts übrig`;
      return "";
    };
    const base = (t) => ({
      id: t.id, date: t.date, amount: t.amount, type: t.type, note: t.note, person_id: t.person_id, account_id: t.account_id,
      item_id: t.item_id, category_id: t.category_id, tax: t.tax ?? null, splits: t.splits || [],
    });
    const save = async () => {
      error.value = check();
      if (error.value) return;
      const old = tx.value;
      const data = { ...base(old), person_id: form.person_id, note: form.note, tax: form.tax, splits: [] };
      if (mode.value === "split") {
        data.splits = parts.value.map((p, i) => ({
          ...decode(p.target), amount: amountOf(p, i) * sign.value, person_id: p.person_id, note: p.note,
        }));
      } else {
        Object.assign(data, decode(form.target));
        // Einnahme in einem Bereich = Gutschrift: zählt als negative Ausgabe
        if (old.type === "income" && data.category_id) Object.assign(data, { type: "expense", amount: -Math.abs(old.amount) });
      }
      const same = mode.value === "one" && form.same && counterparty.value && (data.item_id || data.category_id);
      busy.value = true;
      try {
        await s.call("save_transaction", data);
        let count = 0;
        if (same) {
          const target = data.item_id ? { item_id: data.item_id } : { category_id: data.category_id };
          const pattern = `^${counterparty.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
          count = (await s.call("bulk_assign", { match: { counterparty: pattern, type: data.type }, target })).count;
          if (form.rule) {
            try { await s.call("save_rule", { pattern: counterparty.value, ...target }); } catch (_e) { /* Gegenpartei zu kurz: keine Regel */ }
          }
        }
        close();
        if (same) s.notify(count > 1 ? `Gespeichert, ${count} Buchungen dieser Gegenpartei` : "Gespeichert");
        else {
          s.notify(data.splits.length ? `Auf ${data.splits.length} Teile aufgeteilt` : "Gespeichert", {
            label: "Rückgängig", run: () => s.write("save_transaction", base(old), "Rückgängig gemacht"),
          });
        }
        await s.reload();
      } catch (err) {
        error.value = err?.message || String(err);
      } finally {
        busy.value = false;
      }
    };
    return { s, tx, paperlessUrl, docUrl, error, busy, mode, form, parts, sign, rest, bar, counterparty, close, setMode, amountOf, color, addPart, removePart, save, euro, dateLabel, txTitle };
  },
  template: `
  <div class="haf-dialog-bg" @click.self="close" @keydown.esc="close">
    <div class="haf-dialog txd" role="dialog" aria-modal="true" aria-label="Buchung bearbeiten">
      <header>
        <h2>{{ tx ? txTitle(tx) : 'Buchung' }}</h2>
        <button class="btn icon" @click="close" aria-label="Schließen"><ha-icon icon="mdi:close"></ha-icon></button>
      </header>
      <p v-if="!tx" class="muted">{{ error || 'Lade …' }}</p>
      <form v-else @submit.prevent="save">
        <div class="txd-top"><span class="txd-amount num" :class="{ income: tx.type === 'income' || tx.amount < 0 }">{{ euro(tx.amount) }}</span>
          <span class="muted">{{ dateLabel(tx.date) }} · {{ s.accountName(tx.account_id) }}<template v-if="counterparty && counterparty !== txTitle(tx)"><br />{{ counterparty }}</template></span></div>
        <p v-for="d in tx.documents" :key="d.id" class="small txd-doc"><ha-icon icon="mdi:file-pdf-box"></ha-icon>
          <a v-if="paperlessUrl" :href="docUrl(d)" target="_blank" rel="noopener noreferrer">{{ d.title || 'Kontoauszug in Paperless' }}</a><span v-else>{{ d.title }}</span></p>
        <div v-if="tx.type === 'expense'" class="seg txd-mode">
          <button type="button" :class="{ on: mode === 'one' }" :aria-pressed="mode === 'one'" @click="setMode('one')">Eine Kategorie</button>
          <button type="button" :class="{ on: mode === 'split' }" :aria-pressed="mode === 'split'" @click="setMode('split')">Aufteilen</button>
        </div>

        <template v-if="mode === 'one'">
          <div class="haf-form">
            <label class="wide">Kategorie<TargetSelect :store="s" :tx="tx" :amount="tx.amount" v-model="form.target" /></label>
          </div>
          <label v-if="counterparty && form.target" class="tx-same small"><input type="checkbox" v-model="form.same" /> alle Buchungen von „{{ counterparty }}“ ebenso zuordnen</label>
          <label v-if="counterparty && form.target && form.same" class="tx-same small"><input type="checkbox" v-model="form.rule" /> für künftige Importe merken</label>
        </template>

        <template v-else>
          <div class="txd-bar" aria-hidden="true"><span v-for="b in bar" :key="b.key" :style="{ flexGrow: b.value, background: b.color }"></span></div>
          <div v-for="(p, i) in parts" :key="p.key" class="txd-part" :style="{ '--cat': color(p.target) }">
            <TargetSelect :store="s" :tx="tx" :amount="amountOf(p, i)" v-model="p.target" />
            <span v-if="i === 0" class="txd-rest num strong" :class="{ negative: rest <= 0 }" title="Rest der Buchung">{{ euro(rest) }}</span>
            <input v-else class="amount" v-model="p.amount" inputmode="decimal" placeholder="0,00 €" :aria-label="'Betrag Teil ' + (i + 1)" />
            <button type="button" class="btn icon" @click="removePart(i)" :aria-label="'Teil ' + (i + 1) + ' entfernen'"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
            <select v-model="p.person_id" :aria-label="'Für, Teil ' + (i + 1)">
              <option :value="null">Familie</option><option v-for="x in s.data.persons" :key="x.id" :value="x.id">{{ x.name }}</option>
            </select>
            <input class="txd-note" v-model="p.note" maxlength="200" placeholder="Notiz, z. B. Putzmittel" :aria-label="'Notiz Teil ' + (i + 1)" />
          </div>
          <div class="row wrap"><button type="button" class="btn text" @click="addPart"><ha-icon icon="mdi:plus"></ha-icon>Teil hinzufügen</button>
            <span class="muted small">Der erste Teil bekommt automatisch den Rest.</span></div>
        </template>

        <div class="haf-form">
          <label v-if="mode === 'one'">Für
            <select v-model="form.person_id"><option :value="null">Familie</option><option v-for="p in s.data.persons" :key="p.id" :value="p.id">{{ p.name }}</option></select></label>
          <label>Steuererklärung
            <select v-model="form.tax"><option :value="null">{{ mode === 'one' && form.target.startsWith('i:') ? 'wie beim Posten' : 'noch nicht geprüft' }}</option>
              <option :value="1">steuerlich relevant</option><option :value="0">nicht relevant</option></select></label>
          <label class="wide">Verwendungszweck / Notiz<input v-model="form.note" maxlength="300" /></label>
        </div>
        <div v-if="error" class="error" role="alert">{{ error }}</div>
        <div class="row"><span class="spacer"></span><button type="button" class="btn text" @click="close">Abbrechen</button>
          <button type="submit" class="btn primary" :disabled="busy">Speichern</button></div>
      </form>
    </div>
  </div>`,
};
