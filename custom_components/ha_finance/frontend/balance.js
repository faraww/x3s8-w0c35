// Kontostand zum Stichtag: echten Stand eintragen und mit dem errechneten vergleichen (Einnahmen − Ausgaben ±
// Umbuchungen seit dem vorigen Stand). Eine Abweichung zeigt fehlende oder doppelte Buchungen; die Monatsübersicht
// und weitere Stichtage dazwischen grenzen sie ein.
import { computed, reactive, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { MONTHS, dateLabel, euro, parseEuro, remember, todayIso } from "./format.js";

export const BalanceCard = {
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const res = ref(null);
    const open = remember("haf-balance-open", true);
    const expanded = ref(null); // account_id
    const form = reactive({ account_id: null, date: todayIso(), amount: "", error: "" });
    const moves = reactive({ key: null, rows: [], loading: false });

    const load = async () => {
      try {
        res.value = await s.call("balances");
      } catch (_e) {
        res.value = null;
      }
    };
    watch(() => s.data, load, { immediate: true });

    const accounts = computed(() => (s.data?.accounts || []).filter((a) => a.kind !== "cash" && (s.account == null || a.id === s.account)));
    const byAccount = computed(() => new Map((res.value?.accounts || []).map((r) => [r.account_id, r])));
    watch(accounts, (list) => {
      if (!list.some((a) => a.id === form.account_id)) form.account_id = list[0]?.id ?? null;
    }, { immediate: true });

    const latest = (r) => (r?.periods?.length ? r.periods[r.periods.length - 1] : null);
    const ok = (diff) => Math.abs(diff) < 100; // unter 1 € gilt als stimmig
    const save = async () => {
      form.error = "";
      const cents = parseEuro(String(form.amount).replace(/^\+/, ""));
      if (cents == null || !form.account_id || !form.date) {
        form.error = "Konto, Datum und Betrag angeben (z. B. 1.234,56 oder -250).";
        return;
      }
      const done = await s.write("save_balance", { account_id: form.account_id, date: form.date, amount: cents }, "Kontostand gespeichert");
      if (done) {
        form.amount = "";
        expanded.value = form.account_id;
      }
    };
    const remove = (b) => s.write("delete_balance", { id: b.id }, "Kontostand gelöscht");

    const monthRange = (period, m) => {
      // Monat innerhalb des Zeitraums: (Monatsanfang − 1 Tag bzw. Zeitraumbeginn, Monatsende bzw. Zeitraumende]
      const [y, mo] = m.month.split("-").map(Number);
      const prev = new Date(Date.UTC(y, mo - 1, 0)).toISOString().slice(0, 10);
      const last = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
      return { start: prev < period.from ? period.from : prev, end: last > period.to ? period.to : last };
    };
    const showMoves = async (acc, period, m) => {
      const key = `${acc}|${period.from}|${m.month}`;
      if (moves.key === key) { moves.key = null; return; }
      Object.assign(moves, { key, rows: [], loading: true });
      try {
        const { start, end } = monthRange(period, m);
        const rows = await s.call("balance_moves", { account_id: acc, start, end });
        if (moves.key === key) Object.assign(moves, { rows, loading: false });
      } catch (_e) {
        if (moves.key === key) Object.assign(moves, { rows: [], loading: false });
      }
    };
    const monthName = (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
    const kindLabel = { income: "Einnahme", expense: "Ausgabe", transfer_in: "Umbuchung herein", transfer_out: "Umbuchung hinaus" };
    const signed = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + euro(Math.abs(v));

    return { s, res, open, expanded, form, moves, accounts, byAccount, latest, ok, save, remove, showMoves, monthName,
      kindLabel, signed, euro, dateLabel };
  },
  template: `
  <section class="haf-card bal-card">
    <header class="fold" :class="{ shut: !open }" @click="open = !open">
      <h2><ha-icon :icon="open ? 'mdi:chevron-down' : 'mdi:chevron-right'"></ha-icon>Kontostand abgleichen</h2>
      <span class="muted small">erfasst gegen errechnet</span>
    </header>
    <template v-if="open">
      <p v-if="!(res && res.balances.length)" class="muted small">Trag den echten Kontostand zu einem Stichtag ein (z. B. aus dem Auszug zum Monatsende).
        Ab dem zweiten Stand rechnet das Modul nach, ob alle Einnahmen, Ausgaben und Umbuchungen dazwischen erfasst sind.</p>
      <div v-for="a in accounts" :key="a.id" class="bal-acc">
        <template v-if="byAccount.get(a.id)">
          <button class="bal-head" :aria-expanded="expanded === a.id" @click="expanded = expanded === a.id ? null : a.id">
            <span class="tx-main"><span class="tx-title">{{ a.name }}</span>
              <span class="tx-sub" v-if="latest(byAccount.get(a.id))">am {{ dateLabel(latest(byAccount.get(a.id)).to) }}: erfasst {{ euro(latest(byAccount.get(a.id)).end) }} · errechnet {{ euro(latest(byAccount.get(a.id)).expected) }}</span>
              <span class="tx-sub" v-else>Stand am {{ dateLabel(byAccount.get(a.id).balances[0].date) }}: {{ euro(byAccount.get(a.id).balances[0].amount) }} · für den Abgleich einen zweiten Stand eintragen</span></span>
            <span v-if="latest(byAccount.get(a.id))" class="bal-diff" :class="ok(latest(byAccount.get(a.id)).diff) ? 'good' : 'bad'">
              {{ ok(latest(byAccount.get(a.id)).diff) ? 'stimmt' : signed(latest(byAccount.get(a.id)).diff) }}</span>
            <ha-icon :icon="expanded === a.id ? 'mdi:chevron-up' : 'mdi:chevron-down'"></ha-icon>
          </button>
          <div v-if="expanded === a.id" class="bal-body">
            <div v-for="p in byAccount.get(a.id).periods.slice().reverse()" :key="p.from + p.to" class="bal-period">
              <div class="bal-sum">
                <b>{{ dateLabel(p.from) }} → {{ dateLabel(p.to) }}</b>
                <span>Start {{ euro(p.start) }} · Einnahmen {{ signed(p.income) }} · Ausgaben {{ signed(-p.expenses) }}
                  · Umbuchungen {{ signed(p.transfers_in - p.transfers_out) }} = errechnet <b>{{ euro(p.expected) }}</b></span>
                <span>erfasst <b>{{ euro(p.end) }}</b> · Abweichung <b :class="ok(p.diff) ? 'income' : 'negative'">{{ ok(p.diff) ? 'keine' : signed(p.diff) }}</b>
                  <template v-if="p.planned"> · davon Umbuchungen nur geplant {{ signed(p.planned) }}</template></span>
                <span v-if="!ok(p.diff)" class="muted small">{{ p.diff > 0 ? 'Auf dem Konto ist mehr Geld als erfasst: Einnahmen oder eingehende Umbuchungen fehlen, oder Ausgaben sind doppelt.' : 'Auf dem Konto ist weniger Geld als erfasst: Ausgaben oder ausgehende Umbuchungen fehlen, oder Einnahmen sind doppelt.' }}
                  Einen weiteren Stichtag dazwischen eintragen grenzt den Monat ein.</span>
              </div>
              <table class="haf-table bal-months">
                <thead><tr><th>Monat</th><th class="num">Ein</th><th class="num">Aus</th><th class="num">Umb.</th><th class="num">Saldo</th><th></th></tr></thead>
                <tbody>
                  <template v-for="m in p.months" :key="m.month">
                    <tr>
                      <td>{{ monthName(m.month) }}</td><td class="num">{{ euro(m.income) }}</td><td class="num">{{ euro(m.expenses) }}</td>
                      <td class="num">{{ signed(m.transfers_in - m.transfers_out) }}<span v-if="m.planned" class="muted" title="ohne Ist-Wert, Plan angenommen">*</span></td>
                      <td class="num strong">{{ signed(m.net) }}</td>
                      <td><button class="btn text small-btn" @click="showMoves(a.id, p, m)">{{ moves.key === a.id + '|' + p.from + '|' + m.month ? 'zu' : 'Buchungen' }}</button></td>
                    </tr>
                    <tr v-if="moves.key === a.id + '|' + p.from + '|' + m.month"><td colspan="6" class="bal-moves">
                      <p v-if="moves.loading" class="muted small">wird geladen …</p>
                      <div v-for="(r, i) in moves.rows" :key="i" class="bal-move">
                        <span class="muted">{{ dateLabel(r.date).slice(0, 6) }}</span>
                        <span class="tx-main"><span class="tx-title">{{ r.label || kindLabel[r.kind] }}</span>
                          <span class="tx-sub">{{ kindLabel[r.kind] }}<template v-if="r.plan"> · nur geplant</template></span></span>
                        <span class="num" :class="{ income: r.amount > 0 }">{{ signed(r.amount) }}</span>
                      </div>
                      <p v-if="!moves.loading && !moves.rows.length" class="muted small">Keine Bewegungen erfasst.</p>
                    </td></tr>
                  </template>
                  <tr v-if="!p.months.length"><td colspan="6" class="muted small">Keine Bewegungen erfasst.</td></tr>
                </tbody>
              </table>
            </div>
            <p v-if="byAccount.get(a.id).now" class="muted small">Errechnet heute (seit {{ dateLabel(byAccount.get(a.id).now.from) }}): <b>{{ euro(byAccount.get(a.id).now.expected) }}</b></p>
            <div class="bal-list">
              <span v-for="b in byAccount.get(a.id).balances" :key="b.id" class="chip">{{ dateLabel(b.date) }} {{ euro(b.amount) }}
                <button class="btn icon" @click="remove(b)" :aria-label="'Stand vom ' + dateLabel(b.date) + ' löschen'"><ha-icon icon="mdi:close"></ha-icon></button></span>
            </div>
          </div>
        </template>
      </div>
      <form class="inline-form bal-form" @submit.prevent="save">
        <select v-if="accounts.length > 1" v-model="form.account_id" aria-label="Konto">
          <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select>
        <input type="date" v-model="form.date" aria-label="Stichtag" />
        <input v-model="form.amount" inputmode="decimal" placeholder="Kontostand, z. B. 1.234,56" aria-label="Kontostand" />
        <button class="btn primary" type="submit">Stand eintragen</button>
      </form>
      <div v-if="form.error" class="error">{{ form.error }}</div>
    </template>
  </section>`,
};
