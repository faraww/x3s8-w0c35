// Wiederkehrende Zahlungen ohne festen Posten (Abos, Verträge): als Posten übernehmen, einem Posten zuordnen
// oder ausblenden. Die Erkennung läuft im Server (gleicher Vertrag bzw. Händler, ähnlicher Betrag, fester Rhythmus).
import { computed, reactive, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { dateLabel, displayName, euro, remember } from "./format.js";

const RHYTHM = { 1: "monatlich", 2: "alle 2 Monate", 3: "vierteljährlich", 6: "halbjährlich", 12: "jährlich" };

export const RecurringCard = {
  props: { store: { type: Object, required: true }, type: { type: String, default: "expense" } },
  setup(props) {
    const s = props.store;
    const list = ref([]);
    const open = remember("haf-recurring-open", true);
    const busy = ref(false);
    const form = reactive({}); // key -> {category_id, item}

    const load = async () => {
      try {
        const res = await s.call("recurring");
        list.value = res.suggestions || [];
        for (const r of list.value) {
          if (!form[r.key]) form[r.key] = { category_id: r.category_id, item: guessItem(r), name: r.name };
        }
      } catch (_e) {
        list.value = [];
      }
    };
    // vorhandener Posten mit dem Namen des Händlers (z. B. Posten „Netflix“, Buchungen noch ohne Zuordnung)
    const simple = (t) => displayName(String(t || "")).toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();
    const guessItem = (r) => {
      const name = ` ${simple(r.name)} `;
      const hit = (s.data?.items || []).find((i) => i.active && i.type === r.type && simple(i.name).length >= 3
        && name.includes(` ${simple(i.name)} `));
      return hit ? String(hit.id) : "";
    };
    watch(() => s.data, load, { immediate: true });

    const shown = computed(() => list.value.filter((r) => r.type === props.type));
    const items = computed(() => (s.data?.items || []).filter((i) => i.active && i.type === props.type));

    const adopt = async (r) => {
      const f = form[r.key];
      busy.value = true;
      try {
        const payload = { tx_ids: r.tx_ids };
        if (f.item) payload.item_id = Number(f.item);
        else {
          payload.item = {
            name: (f.name || r.name).trim(), type: r.type, kind: "fixed", category_id: f.category_id ?? null,
            person_id: r.person_id, account_id: r.account_id, interval: r.interval, start_month: r.start_month,
            amount: r.amount, valid_from: r.first.slice(0, 7),
            note: r.mandate ? `Mandat ${r.mandate}` : r.via ? `über ${r.via}` : "",
          };
        }
        const res = await s.write("recurring_adopt", payload,
          f.item ? `${r.count} Buchungen zugeordnet` : `Posten „${payload.item.name}“ angelegt, ${r.count} Buchungen zugeordnet`);
        if (res && !f.item) {
          const it = s.data?.items.find((i) => i.id === res.id);
          if (it) s.editor = { item: it };
        }
      } finally {
        busy.value = false;
      }
    };
    const dismiss = (r) => s.write("dismiss", { key: r.key, kind: "recurring" }, `„${r.name}“ ausgeblendet`);
    const rhythm = (r) => RHYTHM[r.interval] || `alle ${r.interval} Monate`;
    const canAdopt = (r) => !!form[r.key]?.item || (props.type !== "expense" || form[r.key]?.category_id != null);

    return { s, list, shown, open, busy, form, items, adopt, dismiss, rhythm, canAdopt, euro, dateLabel, displayName };
  },
  template: `
  <section v-if="shown.length" class="haf-card rec-card">
    <header class="fold" :class="{ shut: !open }" @click="open = !open">
      <h2><ha-icon :icon="open ? 'mdi:chevron-down' : 'mdi:chevron-right'"></ha-icon><ha-icon icon="mdi:repeat"></ha-icon>
        Wiederkehrend ohne Posten <span class="muted count">{{ shown.length }}</span></h2>
      <span class="muted small">aus euren Buchungen erkannt</span>
    </header>
    <template v-if="open">
      <div v-for="r in shown" :key="r.key" class="rec-row">
        <div class="rec-head">
          <span class="tx-main"><span class="tx-title">{{ r.name }}<span v-if="r.via" class="muted small"> über {{ r.via }}</span></span>
            <span class="tx-sub">{{ rhythm(r) }} · {{ r.count }}× seit {{ dateLabel(r.first) }} · zuletzt {{ dateLabel(r.last) }}<template v-if="r.mandate"> · Mandat {{ r.mandate }}</template></span></span>
          <span class="num strong">{{ euro(r.amount) }}<span v-if="r.amounts_vary" class="muted small" title="Betrag hat sich geändert, hier der letzte"> zuletzt</span></span>
        </div>
        <div class="rec-actions">
          <input v-if="!form[r.key].item" class="grow" v-model="form[r.key].name" aria-label="Name des Postens" />
          <select v-if="!form[r.key].item && type === 'expense'" v-model="form[r.key].category_id" aria-label="Bereich">
            <option :value="null">– Bereich –</option>
            <option v-for="c in s.data.categories" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <select v-model="form[r.key].item" aria-label="vorhandener Posten">
            <option value="">neuer Posten</option>
            <option v-for="it in items" :key="it.id" :value="String(it.id)">zu „{{ displayName(it.name) }}“</option>
          </select>
          <button class="btn primary" :disabled="busy || !canAdopt(r)" @click="adopt(r)">{{ form[r.key].item ? 'Zuordnen' : 'Anlegen' }}</button>
          <button class="btn text" :disabled="busy" @click="dismiss(r)">Ausblenden</button>
        </div>
      </div>
    </template>
  </section>`,
};
