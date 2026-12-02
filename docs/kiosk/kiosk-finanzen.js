// Beispiel: Tab "Finanzen" für ein eigenes Vue-3-Panel (Kiosk), ohne Build-Schritt.
//
// Die Finanz-App bringt ihr eigenes Vue und Shadow-DOM mit; dieser Tab hängt sie
// nur in ein <div>. Im Kiosk-Modus verlangt sie immer die PIN (serverseitig
// geprüft) und sperrt sich nach der in den Optionen eingestellten Inaktivität.
//
// Einbau: Datei ins eigene Panel kopieren, als Tab/Komponente registrieren und
// das aktuelle hass-Objekt als Prop "hass" durchreichen.

export default {
  name: "KioskFinanzen",
  props: { hass: { type: Object, required: true } },
  data() {
    return { error: "" };
  },
  async mounted() {
    try {
      // Version holen, damit immer die passende (ungecachte) Fassung geladen wird
      const status = await this.hass.callWS({ type: "ha_finance/status", kiosk: true });
      // Volle URL: aus Blob-Modulen heraus lassen sich reine Pfade nicht auflösen
      const url = new URL(`/ha_finance_static/${status.version}/app.js`, window.location.origin).href;
      const mod = await import(url);
      this.app = mod.mountFinance(this.$refs.host, { hass: this.hass, kiosk: true });
    } catch (err) {
      this.error = (err && err.message) || "Finanzen nicht erreichbar";
    }
  },
  watch: {
    hass(next) {
      if (this.app) this.app.setHass(next);
    },
  },
  beforeUnmount() {
    if (this.app) this.app.unmount();
    this.app = null;
  },
  template: `
    <div class="kiosk-finanzen" style="height: 100%; overflow: auto;">
      <div v-if="error" style="padding: 24px;">{{ error }}</div>
      <div ref="host" style="min-height: 100%;"></div>
    </div>`,
};
