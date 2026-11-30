// Sperrbildschirm mit PIN-Feld; optional Schnellerfassung ohne PIN.
import { onBeforeUnmount, onMounted, ref } from "./vendor/vue.esm-browser.prod.js";
import { EntryForm } from "./transactions.js";

export const LockScreen = {
  components: { EntryForm },
  props: { store: { type: Object, required: true } },
  setup(props) {
    const s = props.store;
    const pin = ref("");
    const error = ref("");
    const busy = ref(false);
    const quickOpen = ref(false);
    const quickLists = ref(null);

    const press = async (d) => {
      if (busy.value || pin.value.length >= 4) return;
      error.value = "";
      pin.value += d;
      if (pin.value.length === 4) {
        busy.value = true;
        try {
          await s.unlock(pin.value);
        } catch (err) {
          error.value = err.message || "PIN falsch";
        } finally {
          pin.value = "";
          busy.value = false;
        }
      }
    };
    const back = () => {
      pin.value = pin.value.slice(0, -1);
    };
    const onKey = (ev) => {
      if (quickOpen.value) return;
      if (/^\d$/.test(ev.key)) press(ev.key);
      else if (ev.key === "Backspace") back();
    };
    onMounted(() => window.addEventListener("keydown", onKey));
    onBeforeUnmount(() => window.removeEventListener("keydown", onKey));

    const openQuick = async () => {
      try {
        quickLists.value = await s.call("quick_data");
        quickOpen.value = true;
      } catch (err) {
        s.notify(err.message || "Fehler");
      }
    };

    return { s, pin, error, busy, press, back, quickOpen, openQuick, quickLists };
  },
  template: `
  <div class="haf-lock">
    <template v-if="!quickOpen">
      <ha-icon class="lock-icon" icon="mdi:lock-outline"></ha-icon>
      <h2>Finanzen gesperrt</h2>
      <p class="muted">PIN eingeben</p>
      <div class="pin-dots" :class="{ shake: error }">
        <span v-for="i in 4" :key="i" :class="{ on: pin.length >= i }"></span>
      </div>
      <div class="error" aria-live="polite">{{ error }}</div>
      <div class="pin-pad">
        <button v-for="d in ['1','2','3','4','5','6','7','8','9']" :key="d" @click="press(d)" :disabled="busy">{{ d }}</button>
        <span></span>
        <button @click="press('0')" :disabled="busy">0</button>
        <button @click="back" aria-label="Löschen"><ha-icon icon="mdi:backspace-outline"></ha-icon></button>
      </div>
      <button v-if="s.status && s.status.access === 'quick'" class="btn text" @click="openQuick">
        <ha-icon icon="mdi:cash-plus"></ha-icon>Ausgabe ohne PIN erfassen
      </button>
    </template>
    <div v-else class="haf-card quick">
      <header><h2>Ausgabe erfassen</h2><button class="btn icon" @click="quickOpen = false" aria-label="Schließen"><ha-icon icon="mdi:close"></ha-icon></button></header>
      <EntryForm :store="s" :lists="quickLists" quick @done="quickOpen = false" />
    </div>
  </div>`,
};
