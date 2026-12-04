// Buchungen eines Postens ansehen; offene Einzelausgaben desselben Bereichs direkt zuordnen.
import { computed, onMounted, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { dateLabel, euro } from "./format.js";
import { TxAssign } from "./assign.js";

const title = (r) => (r.note && !/^\d|Uhr|Einkauf|KAUFUMSATZ/.test(r.note) ? r.note : r.counterparty || r.note || "Buchung");

export const ItemTx = {
  components: { TxAssign },
  props: { store: { type: Object, required: true }, item: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const data = ref(null);
    const open = ref(null);
    const limit = ref(20);
    const year = computed(() => s.year || new Date().getFullYear());
    const load = async () => {
      try {
        data.value = await s.call("item_transactions", { item_id: props.item.id, year: year.value });
      } catch (err) {
        s.notify(err.message || "Fehler");
      }
    };
    onMounted(load);
    watch(() => s.revision, load);
    const sum = computed(() => (data.value?.booked || []).filter((r) => r.date.startsWith(String(year.value)))
      .reduce((x, r) => x + r.amount, 0));
    const sub = (r) => [r.counterparty && r.counterparty !== title(r) ? r.counterparty : "", s.accountName(r.account_id)]
      .filter(Boolean).join(" · ");
    const take = (r) => s.write("save_transaction", {
      id: r.id, date: r.date, amount: r.amount, type: r.type, note: r.note, person_id: r.person_id,
      account_id: r.account_id, item_id: props.item.id, category_id: null,
    }, `Zugeordnet: ${props.item.name}`);
    const catName = computed(() => s.category(props.item.category_id)?.name || "");
    return { s, data, open, limit, year, sum, sub, take, title, catName, dateLabel, euro };
  },
  template: `
  <div class="post-tx" @click.stop>
    <p v-if="!data" class="muted small">Lade …</p>
    <template v-else>
      <div class="cat-tx-head"><span>Buchungen dieses Postens</span>
        <span class="num">{{ data.booked.length }}<template v-if="data.booked.length"> · {{ year }}: {{ euro(sum) }}</template></span></div>
      <p v-if="!data.booked.length" class="muted small">Noch keine Buchung zugeordnet – der Betrag ist ein Plan- bzw. Schätzwert<template v-if="item.note"> ({{ item.note }})</template>.</p>
      <template v-for="r in data.booked.slice(0, limit)" :key="r.id">
        <button class="cat-tx-row" :class="{ open: open === r.id }" @click="open = open === r.id ? null : r.id">
          <span class="muted">{{ dateLabel(r.date).slice(0, 6) }}{{ r.date.slice(0, 4) !== String(year) ? ' ' + r.date.slice(2, 4) : '' }}</span>
          <span class="tx-main"><span class="tx-title">{{ title(r) }}</span><span class="tx-sub">{{ sub(r) }}</span></span>
          <span class="num strong">{{ euro(r.amount) }}</span>
          <ha-icon v-if="!s.kiosk" class="row-edit" icon="mdi:pencil-outline" title="Zuordnung ändern"></ha-icon>
        </button>
        <div v-if="open === r.id" class="cat-tx-detail muted small">
          <div v-if="r.counterparty">Gegenpartei: {{ r.counterparty }}</div>
          <div v-if="r.note">Verwendungszweck: {{ r.note }}</div>
          <div>{{ dateLabel(r.date) }} · {{ s.accountName(r.account_id) }}<template v-if="r.source === 'import'"> · aus Kontoimport</template></div>
          <TxAssign v-if="!s.kiosk" :store="s" :tx="r" @done="open = null" />
        </div>
      </template>
      <button v-if="data.booked.length > limit" class="btn text" @click="limit += 50">weitere {{ data.booked.length - limit }} anzeigen</button>
      <template v-if="data.singles.length && !s.kiosk">
        <div class="cat-tx-head singles-head"><span>Einzelausgaben {{ year }} in {{ catName }} ohne Posten</span><span class="num">{{ data.singles.length }}</span></div>
        <div v-for="r in data.singles.slice(0, 30)" :key="'s' + r.id" class="cat-tx-row take-row">
          <span class="muted">{{ dateLabel(r.date).slice(0, 6) }}</span>
          <span class="tx-main"><span class="tx-title">{{ title(r) }}</span><span class="tx-sub">{{ sub(r) }}</span></span>
          <span class="num">{{ euro(r.amount) }}</span>
          <button class="btn text" @click="take(r)" title="diesem Posten zuordnen">zuordnen</button>
        </div>
      </template>
    </template>
  </div>`,
};
