// Sidebar-Panel "Finanzen" (panel_custom).
import { mountFinance } from "./app.js";

class HaFinancePanel extends HTMLElement {
  constructor() {
    super();
    this._hass = null;
    this._narrow = false;
    this._app = null;
  }

  set hass(hass) {
    this._hass = hass;
    if (this._app) this._app.setHass(hass);
    else if (this.isConnected) this._mount();
  }

  get hass() {
    return this._hass;
  }

  set narrow(value) {
    this._narrow = value;
    if (this._app) this._app.setNarrow(value);
  }

  set panel(_value) {
    /* Konfiguration wird nicht benötigt */
  }

  set route(_value) {
    /* keine Unterrouten */
  }

  connectedCallback() {
    if (this._hass && !this._app) this._mount();
  }

  disconnectedCallback() {
    if (this._app) {
      this._app.unmount();
      this._app = null;
    }
  }

  _mount() {
    this._app = mountFinance(this, { hass: this._hass, kiosk: false, narrow: this._narrow });
  }
}

if (!customElements.get("ha-finance-panel")) {
  customElements.define("ha-finance-panel", HaFinancePanel);
}
