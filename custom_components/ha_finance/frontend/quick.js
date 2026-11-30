// Schnellerfassung: Betrag tippen, Kachel antippen, fertig.
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "./vendor/vue.esm-browser.prod.js";
import { euro, todayIso, dateLabel } from "./format.js";

const VISIBLE_TILES = 8;

function isoDaysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "42,5" -> 4250 Cent; leer/ungültig -> 0 */
function toCents(text) {
  if (!text) return 0;
  const [int, dec = ""] = text.split(",");
  return Number(int || "0") * 100 + Number((dec + "00").slice(0, 2));
}

function chooseVariant(variants, personId) {
  return (
    (personId != null && variants.find((v) => v.person_id === personId)) ||
    variants.find((v) => v.person_id == null) ||
    variants[0]
  );
}

export const QuickEntry = {
  props: {
    store: { type: Object, required: true },
    quick: { type: Boolean, default: false }, // gesperrt, nur Schnellerfassung erlaubt
  },
  emits: ["saved"],
  setup(props, { emit }) {
    const s = props.store;
    const ctx = ref(null);
    const error = ref("");
    const amount = ref("");
    const shake = ref(false);
    const mode = ref("tiles"); // tiles | other
    const showAll = ref(false);
    const showDetails = ref(false);
    const busy = ref(false);
    const state = reactive({ personId: null, accountId: null, note: "", dateChoice: "today", customDate: todayIso() });

    const load = async () => {
      try {
        ctx.value = await s.call("quick_data");
        state.personId = ctx.value.default_person_id ?? null;
      } catch (err) {
        error.value = err.message || "Finanzen nicht erreichbar";
      }
    };

    const cents = computed(() => toCents(amount.value));
    const display = computed(() => {
      if (!amount.value) return "0";
      const [int, dec] = amount.value.split(",");
      const grouped = Number(int || "0").toLocaleString("de-DE");
      return dec !== undefined ? `${grouped},${dec}` : grouped;
    });
    const date = computed(() =>
      state.dateChoice === "today" ? todayIso() : state.dateChoice === "yesterday" ? isoDaysAgo(1)
        : state.dateChoice === "2days" ? isoDaysAgo(2) : state.customDate
    );
    const tiles = computed(() => {
      const list = ctx.value?.tiles || [];
      return showAll.value ? list : list.slice(0, VISIBLE_TILES);
    });
    const hiddenCount = computed(() => Math.max(0, (ctx.value?.tiles || []).length - VISIBLE_TILES));
    const personName = computed(() =>
      state.personId == null ? "Familie" : ctx.value?.persons.find((p) => p.id === state.personId)?.name || "?"
    );
    const accountName = computed(() =>
      state.accountId == null ? "Konto automatisch" : ctx.value?.accounts.find((a) => a.id === state.accountId)?.name || "?"
    );

    // Ziffernblock
    const press = (key) => {
      error.value = "";
      let v = amount.value;
      if (key === "back") v = v.slice(0, -1);
      else if (key === ",") {
        if (!v.includes(",")) v = (v || "0") + ",";
      } else {
        const [int, dec] = v.split(",");
        if (dec !== undefined && dec.length >= 2) return;
        if (dec === undefined && int.length >= 7) return;
        v = v === "0" ? key : v + key;
      }
      amount.value = v;
    };
    const onKey = (ev) => {
      const target = ev.composedPath ? ev.composedPath()[0] : ev.target;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (/^\d$/.test(ev.key)) press(ev.key);
      else if (ev.key === "," || ev.key === ".") press(",");
      else if (ev.key === "Backspace") press("back");
      else return;
      ev.preventDefault();
    };
    onMounted(() => {
      load();
      window.addEventListener("keydown", onKey);
    });
    onBeforeUnmount(() => window.removeEventListener("keydown", onKey));

    const needAmount = () => {
      if (cents.value > 0) return false;
      error.value = "Erst den Betrag eintippen";
      shake.value = true;
      setTimeout(() => (shake.value = false), 400);
      return true;
    };

    const defaultAccount = () => {
      if (state.accountId != null) return state.accountId;
      const accounts = ctx.value?.accounts || [];
      const own = state.personId != null && accounts.find((a) => a.person_id === state.personId && a.kind === "private");
      return (own || accounts.find((a) => a.kind === "shared") || {}).id ?? null;
    };

    const save = async (payload, label) => {
      if (busy.value || needAmount()) return;
      busy.value = true;
      const value = cents.value;
      try {
        const res = await s.call("quick_add", {
          amount: value, date: date.value, person_id: state.personId, note: state.note, ...payload,
        });
        amount.value = "";
        state.note = "";
        mode.value = "tiles";
        s.notify(`${euro(value)} · ${label} erfasst`, {
          label: "Rückgängig",
          run: async () => {
            try {
              await s.call("quick_undo", { id: res.id });
              s.notify("Rückgängig gemacht");
              emit("saved");
            } catch (err) {
              s.notify(err.message || "Rückgängig nicht möglich");
            }
          },
        });
        emit("saved");
      } catch (err) {
        error.value = err.message || "Speichern fehlgeschlagen";
      } finally {
        busy.value = false;
      }
    };

    const pickTile = (tile) => {
      const v = chooseVariant(tile.variants, state.personId);
      save(
        { item_id: v.item_id, category_id: v.category_id, account_id: state.accountId ?? v.account_id },
        tile.label
      );
    };
    const pickCategory = (cat) => {
      save({ item_id: null, category_id: cat.id, account_id: defaultAccount() }, state.note || cat.name);
    };

    return {
      s, ctx, error, amount, display, shake, mode, tiles, hiddenCount, showAll, showDetails, busy, state,
      date, personName, accountName, press, pickTile, pickCategory, dateLabel,
      // Umbruch nach Schrägstrich erlauben ("Strom/Wasser")
      breakable: (text) => text.replace(/\//g, "/\u200b"),
    };
  },
  template: `
  <div class="qe" :class="{ locked: quick }">
    <div v-if="!ctx && !error" class="muted">Lade …</div>
    <template v-else-if="ctx">
      <div class="qe-amount-col">
        <div class="qe-top">
          <select v-model="state.dateChoice" class="qe-date" aria-label="Datum">
            <option value="today">Heute</option>
            <option value="yesterday">Gestern</option>
            <option value="2days">Vorgestern</option>
            <option value="custom">Datum wählen …</option>
          </select>
          <input v-if="state.dateChoice === 'custom'" type="date" v-model="state.customDate" class="qe-date" />
        </div>
        <div class="qe-amount" :class="{ empty: !amount, shake }" aria-live="polite">{{ display }} <span>€</span></div>
        <div class="qe-pad">
          <button v-for="k in ['1','2','3','4','5','6','7','8','9',',','0']" :key="k" @click="press(k)">{{ k }}</button>
          <button @click="press('back')" aria-label="Löschen"><ha-icon icon="mdi:backspace-outline"></ha-icon></button>
        </div>
      </div>

      <div class="qe-what">
        <template v-if="mode === 'tiles'">
          <div class="qe-label">Wofür?</div>
          <div class="qe-tiles">
            <button v-for="t in tiles" :key="t.key" class="qe-tile" :style="{ '--tile': t.color || 'var(--haf-neutral)' }"
                    :disabled="busy" @click="pickTile(t)">
              <ha-icon v-if="t.icon" :icon="t.icon"></ha-icon><span>{{ breakable(t.label) }}</span>
            </button>
            <button v-if="hiddenCount && !showAll" class="qe-tile more" @click="showAll = true">+{{ hiddenCount }} weitere</button>
            <button class="qe-tile other" :disabled="busy" @click="mode = 'other'">
              <ha-icon icon="mdi:dots-horizontal"></ha-icon><span>Sonstiges</span>
            </button>
          </div>
        </template>
        <template v-else>
          <div class="qe-label"><button class="btn icon" @click="mode = 'tiles'" aria-label="Zurück"><ha-icon icon="mdi:arrow-left"></ha-icon></button>Sonstiges – Bereich wählen</div>
          <input v-model="state.note" class="qe-note" placeholder="Wofür? z. B. Geschenk (optional)" maxlength="300" />
          <div class="qe-tiles">
            <button v-for="c in ctx.categories" :key="c.id" class="qe-tile" :style="{ '--tile': c.color || 'var(--haf-neutral)' }"
                    :disabled="busy" @click="pickCategory(c)">
              <ha-icon v-if="c.icon" :icon="c.icon"></ha-icon><span>{{ c.name }}</span>
            </button>
          </div>
        </template>

        <div v-if="error" class="error">{{ error }}</div>

        <button class="qe-who" @click="showDetails = !showDetails" :aria-expanded="showDetails">
          <ha-icon icon="mdi:account-outline"></ha-icon>{{ personName }} · {{ accountName }}
          <template v-if="state.dateChoice !== 'today'"> · {{ dateLabel(date) }}</template>
          <ha-icon :icon="showDetails ? 'mdi:chevron-up' : 'mdi:pencil-outline'"></ha-icon>
        </button>
        <div v-if="showDetails" class="qe-details">
          <div class="chips" role="group" aria-label="Für wen">
            <button v-for="p in ctx.persons" :key="p.id" class="chip-btn" :class="{ on: state.personId === p.id }" @click="state.personId = p.id">{{ p.name }}</button>
            <button class="chip-btn" :class="{ on: state.personId == null }" @click="state.personId = null">Familie</button>
          </div>
          <select v-model="state.accountId" aria-label="Konto">
            <option :value="null">Konto automatisch (aus dem Posten)</option>
            <option v-for="a in ctx.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
          <input v-if="mode === 'tiles'" v-model="state.note" placeholder="Notiz (optional)" maxlength="300" />
        </div>
      </div>
    </template>
    <div v-else class="error">{{ error }}</div>
  </div>`,
};
