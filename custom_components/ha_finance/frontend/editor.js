// Dialog zum Anlegen und Bearbeiten eines Postens.
import { computed, reactive, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { INTERVALS, MONTHS, currentMonthKey, euro, monthLabel, parseEuro, plain } from "./format.js";

export const ItemEditor = {
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const form = reactive({});
    const error = ref("");
    const newAmount = reactive({ amount: "", from: currentMonthKey() });
    const newOverride = reactive({ month: currentMonthKey(), amount: "", note: "" });
    const confirmDelete = ref(false);

    const current = computed(() => {
      // nach dem Speichern aktuelle Daten aus dem Store zeigen
      const id = s.editor?.item?.id;
      return id ? s.data?.items.find((i) => i.id === id) || s.editor.item : s.editor?.item;
    });

    const load = () => {
      const it = s.editor?.item;
      if (!it) return;
      Object.assign(form, {
        id: it.id, name: it.name, type: it.type, kind: it.kind, category_id: it.category_id,
        person_id: it.person_id, account_id: it.account_id, target_account_id: it.target_account_id,
        interval: it.interval, start_month: it.start_month, months: [...(it.months || [])],
        begin: it.begin || "", end: it.end || "", note: it.note || "", active: it.active, tax: it.tax ?? null, irregular: !!it.irregular,
        amount: "", valid_from: it.begin || currentMonthKey(),
      });
      error.value = "";
      confirmDelete.value = false;
    };
    watch(() => s.editor, load, { immediate: true });

    const isNew = computed(() => !form.id);
    const toggleMonth = (m) => {
      form.months = form.months.includes(m) ? form.months.filter((x) => x !== m) : [...form.months, m].sort((a, b) => a - b);
    };

    const save = async () => {
      error.value = "";
      const payload = {
        id: form.id || undefined, name: form.name, type: form.type, kind: form.type === "expense" ? form.kind : "fixed",
        category_id: form.type === "expense" ? form.category_id : null,
        person_id: form.person_id, account_id: form.account_id,
        target_account_id: form.type === "transfer" ? form.target_account_id : null,
        interval: Number(form.interval), start_month: form.start_month ? Number(form.start_month) : null,
        months: form.months, begin: form.begin || null, end: form.end || null, note: form.note, active: form.active, tax: form.tax, irregular: form.kind === "variable" && form.irregular,
      };
      if (isNew.value) {
        const cents = parseEuro(form.amount);
        if (cents === null) {
          error.value = "Betrag ungültig";
          return;
        }
        payload.amount = cents;
        payload.valid_from = form.valid_from || null;
      }
      const res = await s.write("save_item", payload, isNew.value ? "Posten angelegt" : "Posten gespeichert");
      if (res === undefined) return;
      if (isNew.value) s.editor = null;
    };

    const addAmount = async () => {
      const cents = parseEuro(newAmount.amount);
      if (cents === null || !newAmount.from) {
        error.value = "Betrag und Monat angeben";
        return;
      }
      const res = await s.write("set_amount", { item_id: form.id, valid_from: newAmount.from, amount: cents }, `Neuer Betrag ab ${monthLabel(newAmount.from)}`);
      if (res !== undefined) newAmount.amount = "";
    };
    const removeAmount = (from) => s.write("delete_amount", { item_id: form.id, valid_from: from }, "Betrag entfernt");

    const addOverride = async () => {
      const cents = parseEuro(newOverride.amount);
      if (cents === null || !newOverride.month) {
        error.value = "Monat und Betrag angeben";
        return;
      }
      const res = await s.write("set_override", { item_id: form.id, month: newOverride.month, amount: cents, note: newOverride.note }, "Monatswert gespeichert");
      if (res !== undefined) {
        newOverride.amount = "";
        newOverride.note = "";
      }
    };
    const removeOverride = (month) => s.write("set_override", { item_id: form.id, month, amount: null }, "Monatswert entfernt");

    const remove = async () => {
      const res = await s.write("delete_item", { id: form.id }, "Posten gelöscht");
      if (res !== undefined) s.editor = null;
    };
    const archive = async () => {
      form.active = !form.active;
      await save();
    };

    const overrides = computed(() =>
      Object.entries(current.value?.overrides || {}).sort(([a], [b]) => a.localeCompare(b))
    );
    const amounts = computed(() => [...(current.value?.amounts || [])].sort(([a], [b]) => b.localeCompare(a)));

    const isCash = (id) => s.data.accounts.some((a) => a.id === id && a.kind === "cash");
    return {
      s, form, error, isNew, isCash, INTERVALS, MONTHS, toggleMonth, save, newAmount, addAmount, removeAmount,
      newOverride, addOverride, removeOverride, remove, archive, confirmDelete, overrides, amounts, current,
      euro, monthLabel, plain,
    };
  },
  template: `
  <div class="haf-dialog-bg" @click.self="s.editor = null">
    <div class="haf-dialog" role="dialog" aria-modal="true">
      <header>
        <h2>{{ isNew ? 'Neuer Posten' : form.name }}</h2>
        <button class="btn icon" @click="s.editor = null" aria-label="Schließen"><ha-icon icon="mdi:close"></ha-icon></button>
      </header>
      <form class="haf-form" @submit.prevent="save">
        <label class="wide">Name<input v-model="form.name" required maxlength="120" /></label>
        <label>Typ
          <select v-model="form.type">
            <option value="expense">Ausgabe</option><option value="income">Einnahme</option><option value="transfer">Umbuchung</option>
          </select>
        </label>
        <label v-if="form.type === 'expense'">Art
          <select v-model="form.kind"><option value="fixed">fix</option><option value="variable">variabel (Schätzwert)</option><option value="cash">Bargeldabhebung</option></select>
        </label>
        <label v-if="form.type === 'expense'">Bereich
          <select v-model="form.category_id">
            <option :value="null">– ohne –</option>
            <option v-for="c in s.data.categories" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>
        <label>Für
          <select v-model="form.person_id">
            <option :value="null">Familie</option>
            <option v-for="p in s.data.persons" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </label>
        <label>{{ form.type === 'transfer' ? 'Von Konto' : 'Konto' }}
          <select v-model="form.account_id">
            <option :value="null">–</option>
            <option v-for="a in s.data.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </label>
        <p v-if="form.kind === 'cash'" class="muted small wide">Abhebungen zählen nur, soweit sie nicht schon durch bar bezahlte Posten (Konto „Bargeld“) erfasst sind.</p>
        <p v-else-if="isCash(form.account_id)" class="muted small wide"><ha-icon icon="mdi:cash"></ha-icon> Bar bezahlt: wird von den Bargeldabhebungen abgezogen.</p>
        <label v-if="form.type === 'transfer'">Auf Konto
          <select v-model="form.target_account_id">
            <option :value="null">–</option>
            <option v-for="a in s.data.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </label>
        <label>Rhythmus
          <select v-model.number="form.interval">
            <option v-for="i in INTERVALS" :key="i.value" :value="i.value">{{ i.label }}</option>
          </select>
        </label>
        <label v-if="form.interval > 1">Fällig (erster Monat)
          <select v-model="form.start_month">
            <option :value="null">offen – gleichmäßig verteilen</option>
            <option v-for="(m, i) in MONTHS" :key="m" :value="i + 1">{{ m }}</option>
          </select>
        </label>
        <div v-if="form.interval === 0" class="wide months">
          <button v-for="(m, i) in MONTHS" :key="m" type="button" :class="{ on: form.months.includes(i + 1) }" @click="toggleMonth(i + 1)">{{ m }}</button>
        </div>
        <template v-if="isNew">
          <label>Betrag je Fälligkeit (€)<input v-model="form.amount" inputmode="decimal" required /></label>
          <label>gilt ab<input type="month" v-model="form.valid_from" /></label>
        </template>
        <label>Beginn<input type="month" v-model="form.begin" /></label>
        <label>Ende<input type="month" v-model="form.end" /></label>
        <label v-if="form.type !== 'transfer'">Steuererklärung
          <select v-model="form.tax">
            <option :value="null">noch nicht geprüft</option>
            <option :value="1">steuerlich relevant</option>
            <option :value="0">nicht relevant</option>
          </select>
        </label>
        <label v-if="form.kind === 'variable' && form.type === 'expense'" class="check wide"><input type="checkbox" v-model="form.irregular" /> einmalig / unregelmäßig – nicht hochrechnen (Prognose zählt nur Gebuchtes)</label>
        <label class="wide">Notiz<input v-model="form.note" maxlength="500" /></label>
        <div v-if="error" class="error wide">{{ error }}</div>
        <div class="wide row">
          <template v-if="!isNew">
            <button v-if="!confirmDelete" type="button" class="btn text danger" @click="confirmDelete = true">Löschen</button>
            <button v-else type="button" class="btn danger" @click="remove">Wirklich löschen</button>
            <button type="button" class="btn text" @click="archive">{{ form.active ? 'Archivieren' : 'Reaktivieren' }}</button>
          </template>
          <span class="spacer"></span>
          <button type="submit" class="btn primary">Speichern</button>
        </div>
      </form>

      <template v-if="!isNew && current">
        <h3>Beträge</h3>
        <p class="muted small">Ein neuer Betrag gilt ab dem gewählten Monat; frühere Monate behalten den alten Betrag.</p>
        <div v-for="[from, amount] in amounts" :key="from" class="list-row">
          <span>ab {{ from === '1900-01' ? 'Beginn' : monthLabel(from) }}</span>
          <span class="num strong">{{ euro(amount) }}</span>
          <button class="btn icon" :disabled="amounts.length < 2" @click="removeAmount(from)" aria-label="Betrag entfernen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
        </div>
        <form class="inline-form" @submit.prevent="addAmount">
          <input v-model="newAmount.amount" inputmode="decimal" placeholder="Neuer Betrag €" />
          <input type="month" v-model="newAmount.from" />
          <button class="btn" type="submit">Hinzufügen</button>
        </form>

        <h3>Abweichende Monate</h3>
        <p class="muted small">Für Nachzahlungen, Gutschriften oder tatsächliche Werte eines einzelnen Monats.</p>
        <div v-for="[month, amount] in overrides" :key="month" class="list-row">
          <span>{{ monthLabel(month) }}<span v-if="current.override_notes && current.override_notes[month]" class="muted"> · {{ current.override_notes[month] }}</span></span>
          <span class="num strong">{{ euro(amount) }}</span>
          <button class="btn icon" @click="removeOverride(month)" aria-label="Monatswert entfernen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
        </div>
        <form class="inline-form" @submit.prevent="addOverride">
          <input type="month" v-model="newOverride.month" />
          <input v-model="newOverride.amount" inputmode="decimal" placeholder="Betrag €" />
          <input v-model="newOverride.note" placeholder="Notiz" />
          <button class="btn" type="submit">Setzen</button>
        </form>
      </template>
    </div>
  </div>`,
};
