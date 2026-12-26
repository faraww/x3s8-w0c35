// Buchung zuordnen: Posten oder Bereich wählen, neuen Posten/Bereich direkt anlegen, optional als Regel merken.
import { computed, reactive, ref } from "./vendor/vue.esm-browser.prod.js";
import { displayName } from "./format.js";

const PALETTE = [
  "#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647",
  "#00a3bf", "#b5651d", "#9b3fc4", "#6b8e23",
];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Posten (mit Bereich) oder nur einen Bereich anlegen; liefert { item_id, category_id } zum Zuordnen. */
export async function createTarget(s, form, tx) {
  const newCategory = async () => {
    const name = form.newCategory.trim();
    if (!name) throw new Error("Name des Bereichs fehlt");
    const n = (s.data?.categories || []).length;
    return (await s.call("save_category", { name, color: PALETTE[n % PALETTE.length], icon: "mdi:tag-outline", sort: n })).id;
  };
  if (form.onlyCategory) return { item_id: null, category_id: await newCategory() };
  const name = form.name.trim();
  if (!name) throw new Error("Name des Postens fehlt");
  const categoryId = form.category === "new" ? await newCategory() : Number(form.category) || null;
  if (!categoryId) throw new Error("Bereich wählen");
  // variabler Posten, erste Schätzung = dieser Betrag im Jahr; danach zählen die Buchungen
  const itemId = (await s.call("save_item", {
    name, type: tx.type, kind: "variable", category_id: categoryId, person_id: null,
    account_id: tx.account_id, interval: 12, begin: tx.date.slice(0, 7),
    amount: Math.abs(tx.amount), valid_from: tx.date.slice(0, 7), note: "angelegt aus Buchung",
  })).id;
  return { item_id: itemId, category_id: null };
}

export const TxAssign = {
  props: { store: { type: Object, required: true }, tx: { type: Object, required: true } },
  emits: ["done"],
  setup(props, { emit }) {
    const s = props.store;
    const groups = computed(() => {
      const d = s.data || { categories: [], items: [] };
      return d.categories.filter((c) => !c.excluded || c.id === props.tx.category_id).map((c) => ({
        id: c.id, name: c.name,
        items: d.items.filter((i) => i.active && i.type === props.tx.type && i.category_id === c.id),
      }));
    });
    const isIncome = computed(() => props.tx.type === "income");
    const incomeItems = computed(() => (s.data?.items || []).filter((i) => i.active && i.type === "income"));
    const current = computed(() =>
      props.tx.item_id ? `i:${props.tx.item_id}` : isIncome.value ? "n:" : props.tx.category_id ? `c:${props.tx.category_id}` : "");
    const creating = ref(false);
    const form = reactive({ name: "", category: "", newCategory: "", same: false, rule: true });
    const busy = ref(false);
    const counterparty = computed(() => (props.tx.counterparty || "").trim());

    const choose = (value) => {
      if (value === "new") {
        creating.value = true;
        form.name = "";
        form.category = props.tx.category_id ? String(props.tx.category_id) : "";
        form.newCategory = "";
        return;
      }
      creating.value = false;
      apply(value);
    };

    // nur Zuordnung ändern; alles andere an der Buchung bleibt
    const assignOne = (itemId, categoryId) => {
      const t = props.tx;
      return s.call("save_transaction", {
        id: t.id, date: t.date, amount: t.amount, type: t.type, note: t.note, person_id: t.person_id,
        account_id: t.account_id, item_id: itemId, category_id: itemId ? null : categoryId,
      });
    };
    // gleiche Gegenpartei: alle bisherigen Buchungen und künftige Importe
    const assignSame = async (itemId, categoryId) => {
      if (!counterparty.value || !form.same) return 0;
      const target = itemId ? { item_id: itemId } : { category_id: categoryId };
      const res = await s.call("bulk_assign", {
        match: { counterparty: `^${escapeRe(counterparty.value)}$`, type: props.tx.type }, target,
      });
      if (form.rule) {
        try {
          await s.call("save_rule", { pattern: counterparty.value, ...target });
        } catch (_e) { /* zu kurze Gegenpartei: nur keine Regel */ }
      }
      return res.count;
    };

    const finish = async (message) => {
      s.notify(message);
      await s.reload();
      creating.value = false;
      emit("done");
    };
    const fail = (err) => s.notify(err?.message || String(err));

    const apply = async (value) => {
      if (!value || value === current.value) return;
      const [kind, id] = value.split(":");
      const itemId = kind === "i" ? Number(id) : null;
      const categoryId = kind === "c" ? Number(id) : null;
      busy.value = true;
      if (kind === "g") {
        // Einnahme als Gutschrift im Bereich: wird zur negativen Ausgabe
        try {
          const t = props.tx;
          await s.call("save_transaction", {
            id: t.id, date: t.date, amount: -Math.abs(t.amount), type: "expense", note: t.note, person_id: t.person_id,
            account_id: t.account_id, item_id: null, category_id: Number(id),
          });
          if (form.same && counterparty.value) {
            try { await s.call("save_rule", { pattern: counterparty.value, category_id: Number(id) }); } catch (_e) { /* egal */ }
          }
          await finish("Als Gutschrift zugeordnet – mindert die Ausgaben");
        } catch (err) {
          fail(err);
        } finally {
          busy.value = false;
        }
        return;
      }
      try {
        await assignOne(itemId, categoryId);
        const n = await assignSame(itemId, categoryId);
        await finish(n > 1 ? `Zugeordnet – ${n} Buchungen dieser Gegenpartei` : "Zuordnung geändert");
      } catch (err) {
        fail(err);
      } finally {
        busy.value = false;
      }
    };

    const create = async () => {
      const name = form.name.trim();
      if (!name) return s.notify("Name des Postens fehlt");
      busy.value = true;
      try {
        const itemId = (await createTarget(s, form, props.tx)).item_id;
        await assignOne(itemId, null);
        const n = await assignSame(itemId, null);
        await finish(`Posten „${name}“ angelegt${n > 1 ? ` – ${n} Buchungen zugeordnet` : ""}`);
      } catch (err) {
        fail(err);
      } finally {
        busy.value = false;
      }
    };

    return { s, isIncome, incomeItems, groups, current, creating, form, busy, counterparty, choose, create, displayName };
  },
  template: `
  <div class="tx-assign" @click.stop>
    <select :value="creating ? 'new' : current" :disabled="busy" @change="choose($event.target.value)" aria-label="Zuordnung">
      <option value="" disabled>Zuordnen …</option>
      <template v-if="isIncome">
        <option value="n:">Einnahme ohne Posten</option>
        <optgroup label="Einnahmen-Posten">
          <option v-for="it in incomeItems" :key="it.id" :value="'i:' + it.id">{{ displayName(it.name) }}{{ it.person_id != null ? ' · ' + s.personName(it.person_id) : '' }}</option>
        </optgroup>
        <optgroup label="Gutschrift im Bereich (Erstattung – mindert Ausgaben)">
          <option v-for="g in groups" :key="'g' + g.id" :value="'g:' + g.id">{{ g.name }}</option>
        </optgroup>
      </template>
      <template v-else>
      <option value="new">＋ Neuer Posten …</option>
      <optgroup v-for="g in groups" :key="g.id" :label="g.name">
        <option :value="'c:' + g.id">{{ g.name }} (Einzelausgabe)</option>
        <option v-for="it in g.items" :key="it.id" :value="'i:' + it.id">{{ displayName(it.name) }}{{ it.person_id != null ? ' · ' + s.personName(it.person_id) : '' }}</option>
      </optgroup>
      </template>
    </select>
    <div v-if="creating" class="tx-new">
      <input v-model="form.name" placeholder="Name, z. B. Werkstatt" @keydown.enter="create" />
      <select v-model="form.category" aria-label="Bereich">
        <option value="" disabled>Bereich …</option>
        <option v-for="g in groups" :key="g.id" :value="String(g.id)">{{ g.name }}</option>
        <option value="new">＋ Neuer Bereich …</option>
      </select>
      <input v-if="form.category === 'new'" v-model="form.newCategory" placeholder="Name des Bereichs" />
      <button class="btn primary" :disabled="busy" @click="create">Anlegen</button>
      <button class="btn text" @click="creating = false">Abbrechen</button>
    </div>
    <label v-if="counterparty" class="tx-same small">
      <input type="checkbox" v-model="form.same" /> alle Buchungen von „{{ counterparty }}“ ebenso zuordnen
    </label>
    <label v-if="counterparty && form.same" class="tx-same small">
      <input type="checkbox" v-model="form.rule" /> für künftige Importe merken
    </label>
  </div>`,
};
