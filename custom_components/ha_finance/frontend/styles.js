// Styles (im Shadow-DOM). Farben über Home-Assistant-Theme-Variablen, dadurch hell/dunkel automatisch.
export const STYLES = `
:host { display: block; min-height: 100%; }
.haf-host {
  --haf-bg: var(--primary-background-color, #f5f5f5);
  --haf-card: var(--card-background-color, var(--ha-card-background, #fff));
  --haf-text: var(--primary-text-color, #191919);
  --haf-text2: var(--secondary-text-color, #666);
  --haf-divider: var(--divider-color, rgba(0,0,0,.12));
  --haf-accent: var(--primary-color, #257de0);
  --haf-on-accent: var(--text-primary-color, #fff);
  --haf-neutral: #9c9c9c;
  --haf-critical: var(--error-color, #dc3c3d);
  --haf-good: var(--success-color, #0aac23);
  --haf-warn: var(--warning-color, #c77700);
  --haf-radius: var(--ha-card-border-radius, 12px);
  --haf-hover: color-mix(in srgb, var(--haf-text) 6%, transparent);
  min-height: 100%;
  font-family: inherit;
  color: var(--haf-text);
  background: var(--haf-bg);
  -webkit-font-smoothing: antialiased;
}
* { box-sizing: border-box; }
.haf-root { min-height: 100%; display: flex; flex-direction: column; font-size: 14px; }
.haf-root.kiosk { font-size: 15px; }
button, input, select { font: inherit; color: inherit; }
ha-icon { --mdc-icon-size: 20px; }

/* Kopfzeile */
.haf-header {
  position: sticky; top: 0; z-index: 5; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px;
  padding: 8px 16px; min-height: 56px; background: var(--app-header-background-color, var(--haf-card));
  color: var(--app-header-text-color, var(--haf-text)); border-bottom: 1px solid var(--haf-divider);
}
.haf-root.kiosk .haf-header { background: transparent; color: var(--haf-text); }
.haf-header h1 { font-size: 20px; font-weight: 500; margin: 0 8px 0 0; }
.haf-header select { background: var(--haf-card); color: var(--haf-text); }
.year-nav { display: flex; align-items: center; }
.year-nav .year { font-weight: 600; min-width: 3.2em; text-align: center; font-variant-numeric: tabular-nums; }
.spacer { flex: 1; }

/* Tabs */
.haf-tabs { display: flex; gap: 4px; padding: 8px 16px 0; overflow-x: auto; scrollbar-width: none; border-bottom: 1px solid var(--haf-divider); }
.haf-tabs button {
  display: flex; align-items: center; gap: 6px; padding: 10px 14px; border: 0; background: none; cursor: pointer;
  color: var(--haf-text2); border-bottom: 2px solid transparent; white-space: nowrap;
}
.haf-tabs button.on { color: var(--haf-accent); border-bottom-color: var(--haf-accent); font-weight: 500; }
.narrow .haf-tabs button span { display: none; }
.narrow .haf-tabs button.on span { display: inline; }

.haf-main { width: 100%; max-width: 1200px; margin: 0 auto; padding: 16px; display: flex; flex-direction: column; gap: 16px; }
.haf-overview, .haf-items, .haf-tx, .haf-settings { display: flex; flex-direction: column; gap: 16px; }

/* Karten */
.haf-card { background: var(--haf-card); border-radius: var(--haf-radius); padding: 16px; box-shadow: var(--ha-card-box-shadow, none); border: 1px solid var(--ha-card-border-color, var(--haf-divider)); }
.haf-card > header, .haf-dialog > header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.haf-card h2, .haf-dialog h2 { font-size: 16px; font-weight: 600; margin: 0; display: flex; align-items: center; gap: 8px; }
.haf-dialog h3 { font-size: 14px; font-weight: 600; margin: 20px 0 4px; }
.muted { color: var(--haf-text2); }
.small { font-size: 12px; }
.strong { font-weight: 600; }
.num { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
.negative { color: var(--haf-critical); }
.warn { color: var(--haf-warn); }
.income { color: var(--haf-good); }
.dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; flex: none; }
.tag { display: inline-block; font-size: 11px; padding: 1px 6px; border-radius: 8px; background: var(--haf-hover); color: var(--haf-text2); margin-left: 4px; font-weight: 400; vertical-align: 1px; }
.tag.soft { background: none; border: 1px solid var(--haf-divider); }
.row { display: flex; align-items: center; gap: 8px; }
.row.wrap { flex-wrap: wrap; }
.error { color: var(--haf-critical); font-size: 13px; min-height: 1em; }

/* Buttons und Eingaben */
.btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--haf-divider); background: var(--haf-card); color: var(--haf-text); min-height: 36px;
}
.btn:hover { background: var(--haf-hover); }
.btn.primary { background: var(--haf-accent); color: var(--haf-on-accent); border-color: transparent; }
.btn.primary:hover { filter: brightness(1.08); }
.btn.danger { background: var(--haf-critical); color: #fff; border-color: transparent; }
.btn.text { border-color: transparent; background: none; color: var(--haf-accent); padding: 8px 10px; }
.btn.text.danger { color: var(--haf-critical); background: none; }
.btn.icon { border: 0; background: none; padding: 6px; min-height: 36px; min-width: 36px; justify-content: center; border-radius: 50%; color: inherit; }
.btn.icon:hover { background: var(--haf-hover); }
.btn:disabled { opacity: .4; cursor: default; }
.btn.big { padding: 12px 22px; font-size: 16px; }
.btn.file { cursor: pointer; }
input, select {
  border: 1px solid var(--haf-divider); border-radius: 8px; padding: 8px 10px; background: var(--haf-card);
  min-height: 36px; min-width: 0;
}
input:focus, select:focus { outline: 2px solid var(--haf-accent); outline-offset: -1px; }
input[type=color] { padding: 2px; width: 40px; }
.seg { display: inline-flex; border: 1px solid var(--haf-divider); border-radius: 8px; overflow: hidden; }
.seg button { border: 0; background: var(--haf-card); padding: 7px 12px; cursor: pointer; color: var(--haf-text2); }
.seg button + button { border-left: 1px solid var(--haf-divider); }
.seg button.on { background: var(--haf-accent); color: var(--haf-on-accent); }
.seg.small button { padding: 4px 8px; font-size: 12px; }
.check { display: inline-flex; align-items: center; gap: 6px; color: var(--haf-text2); }
.check input { min-height: 0; }

/* Kennzahlen */
.haf-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
.kpi { background: var(--haf-card); border: 1px solid var(--ha-card-border-color, var(--haf-divider)); border-radius: var(--haf-radius); padding: 14px 16px; }
.kpi-label { color: var(--haf-text2); font-size: 13px; }
.kpi-value { font-size: 26px; font-weight: 600; margin-top: 4px; letter-spacing: -0.01em; }
.kpi.main .kpi-value { font-size: 30px; }
.kpi-sub { color: var(--haf-text2); font-size: 12px; margin-top: 4px; }
.delta.up::before { content: "▲ "; font-size: 9px; }
.delta.down::before { content: "▼ "; font-size: 9px; }
.haf-hints { display: flex; flex-wrap: wrap; gap: 8px; }
.hint { display: inline-flex; align-items: center; gap: 6px; border: 1px dashed var(--haf-divider); background: none; border-radius: 8px; padding: 6px 10px; cursor: pointer; color: var(--haf-text2); }
.hint:hover { background: var(--haf-hover); }

/* Diagramm */
.haf-chart { position: relative; }
.haf-chart svg { display: block; overflow: visible; max-width: 100%; }
.haf-chart .grid line { stroke: var(--haf-divider); stroke-width: 1; }
.haf-chart .grid line.base { stroke: var(--haf-text2); opacity: .5; }
.haf-chart text { fill: var(--haf-text2); font-size: 11px; font-variant-numeric: tabular-nums; }
.haf-chart .xlabels text.current { fill: var(--haf-text); font-weight: 600; }
.haf-chart path { transition: opacity .15s; }
.haf-chart path.future { opacity: .4; }
.haf-chart path.dim { opacity: .25; }
.haf-chart path.future.dim { opacity: .15; }
.haf-tooltip {
  position: absolute; top: 0; transform: translateX(-50%); pointer-events: none; z-index: 3;
  background: var(--haf-card); border: 1px solid var(--haf-divider); border-radius: 8px; padding: 8px 10px;
  box-shadow: 0 4px 16px rgba(0,0,0,.15); min-width: 180px; font-size: 12px;
}
.tt-title { color: var(--haf-text2); display: flex; justify-content: space-between; gap: 8px; }
.tt-tag { font-style: italic; }
.tt-total { font-size: 16px; font-weight: 600; margin: 2px 0 6px; }
.tt-row { display: flex; align-items: center; gap: 6px; }
.tt-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tt-val { font-variant-numeric: tabular-nums; }
.haf-legend { display: flex; gap: 16px; color: var(--haf-text2); font-size: 12px; margin-top: 4px; }
.haf-legend .sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
.haf-legend .sw.future { opacity: .4; }
.chip { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 400; border: 1px solid var(--haf-divider); border-radius: 12px; padding: 2px 8px; cursor: pointer; }

/* Bereiche */
.haf-cats { display: flex; flex-direction: column; }
.cat-row {
  display: grid; grid-template-columns: minmax(120px, 1.4fr) 2fr 90px 80px 56px 64px; align-items: center; gap: 10px;
  padding: 8px 6px; border: 0; border-top: 1px solid var(--haf-divider); background: none; cursor: pointer; text-align: left; width: 100%;
}
.cat-row:first-child { border-top: 0; }
.cat-row:hover, .cat-row.open { background: var(--haf-hover); }
.cat-name { display: flex; align-items: center; gap: 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cat-bar { height: 10px; background: var(--haf-hover); border-radius: 5px; overflow: hidden; }
.cat-bar span { display: block; height: 100%; border-radius: 5px; }
.delta { font-size: 12px; }
.cat-items { padding: 4px 6px 10px 24px; }
.item-row { display: grid; grid-template-columns: 1fr 100px 100px; gap: 10px; padding: 6px 0; border-top: 1px dashed var(--haf-divider); cursor: pointer; }
.item-row:hover { background: var(--haf-hover); }
.item-row.single { cursor: default; }

/* Tabellen */
.haf-scroll { overflow-x: auto; }
.haf-table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
.haf-table th { font-weight: 500; color: var(--haf-text2); text-align: right; padding: 6px 8px; border-bottom: 1px solid var(--haf-divider); white-space: nowrap; }
.haf-table th:first-child { text-align: left; }
.haf-table td { padding: 6px 8px; border-bottom: 1px solid var(--haf-divider); white-space: nowrap; }
.haf-table .sticky { position: sticky; left: 0; background: var(--haf-card); text-align: left; z-index: 1; }
.haf-table tr.cat { cursor: pointer; font-weight: 500; }
.haf-table tr.cat:hover td { background: var(--haf-hover); }
.haf-table tr.sub td { font-size: 13px; color: var(--haf-text2); }
.haf-table tr.sub td.sticky { padding-left: 32px; }
.haf-table .future { font-style: italic; color: var(--haf-text2); }
.haf-table td.override { background: color-mix(in srgb, var(--haf-accent) 12%, transparent); }
.haf-table tfoot td { font-weight: 600; border-top: 2px solid var(--haf-divider); }
.haf-table .caret { display: inline-block; width: 14px; color: var(--haf-text2); }
.haf-table .dot { margin-right: 6px; }
.haf-table.accounts td.num { min-width: 100px; }
.haf-table.accounts ha-icon { --mdc-icon-size: 16px; vertical-align: -2px; }

/* Posten */
.haf-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.haf-toolbar .search { flex: 1; min-width: 140px; }
.haf-filter { color: var(--haf-text2); }
.post { display: flex; gap: 12px; padding: 10px 0; border-top: 1px solid var(--haf-divider); }
.post:first-of-type { border-top: 0; }
.post.inactive { opacity: .55; }
.post-main { flex: 1; min-width: 0; cursor: pointer; }
.post-name { font-weight: 500; }
.post-meta { color: var(--haf-text2); font-size: 12px; margin-top: 2px; }
.post-meta .next { color: var(--haf-accent); }
.post-note { color: var(--haf-text2); font-size: 12px; font-style: italic; margin-top: 2px; }
.post-amount { text-align: right; }
.amount-btn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid transparent; background: none; cursor: pointer; padding: 4px 6px; border-radius: 8px; }
.amount-btn:hover { border-color: var(--haf-divider); }
.amount-btn ha-icon { --mdc-icon-size: 16px; color: var(--haf-text2); }
.quick-amount { display: flex; flex-direction: column; gap: 6px; align-items: stretch; min-width: 200px; }
.quick-amount .amount { text-align: right; font-size: 16px; font-weight: 600; }
.hint-text { font-size: 12px; color: var(--haf-text2); max-width: 200px; }
.add { margin-top: 6px; }

/* Ausgaben */
.haf-entry { display: flex; flex-direction: column; gap: 12px; }
.entry-top { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.amount.big { font-size: 22px; font-weight: 600; width: 160px; text-align: right; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip-btn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--haf-divider); border-radius: 18px; padding: 6px 12px; background: var(--haf-card); cursor: pointer; }
.chip-btn.on { border-color: var(--haf-accent); background: color-mix(in srgb, var(--haf-accent) 14%, var(--haf-card)); font-weight: 500; }
.entry-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px 12px; }
.entry-grid label, .haf-form label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--haf-text2); }
.entry-grid .wide, .haf-form .wide { grid-column: 1 / -1; }
.month-nav { display: flex; align-items: center; gap: 4px; }
.tx-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--haf-divider); }
.tx-main { flex: 1; min-width: 0; }

/* Prognose */
.fc-months { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 12px; }
.fc-month { padding: 10px 12px; border-radius: 10px; background: var(--haf-hover); }
.fc-total { font-size: 22px; font-weight: 600; margin: 2px 0; }
.fc-note { margin: 0 0 8px; }
.fc-table td .dot { margin-right: 6px; }
.fc-table .delta { margin-left: 6px; }
.trend { white-space: nowrap; font-size: 12px; color: var(--haf-text2); }
.small-btn { padding: 2px 6px; min-height: 28px; font-size: 12px; }
.haf-table td.forecast { text-decoration: underline dotted; text-underline-offset: 3px; }

/* Schnellerfassung */
.qe { display: grid; grid-template-columns: minmax(230px, 300px) 1fr; gap: 20px; align-items: start; }
.qe-amount-col { display: flex; flex-direction: column; gap: 10px; }
.qe-top { display: flex; gap: 8px; }
.qe-date { flex: 1; }
.qe-amount { font-size: 40px; font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; padding: 6px 4px; border-bottom: 2px solid var(--haf-accent); letter-spacing: -0.01em; }
.qe-amount span { font-size: 26px; color: var(--haf-text2); font-weight: 500; }
.qe-amount.empty { color: var(--haf-text2); }
.qe-amount.shake { animation: shake .3s; border-bottom-color: var(--haf-critical); }
.qe-pad { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.qe-pad button { height: 56px; border-radius: 12px; border: 1px solid var(--haf-divider); background: var(--haf-card); font-size: 22px; cursor: pointer; display: flex; align-items: center; justify-content: center; touch-action: manipulation; }
.qe-pad button:active { background: var(--haf-hover); }
.qe-what { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.qe-label { display: flex; align-items: center; gap: 4px; color: var(--haf-text2); font-size: 13px; }
.qe-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(136px, 1fr)); gap: 8px; }
.qe-tile { position: relative; display: flex; align-items: center; gap: 8px; min-height: 56px; padding: 8px 12px 8px 16px; border-radius: 12px; border: 1px solid var(--haf-divider); background: var(--haf-card); cursor: pointer; text-align: left; font-weight: 500; overflow: hidden; touch-action: manipulation; }
.qe-tile::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 5px; background: var(--tile); }
.qe-tile ha-icon { --mdc-icon-size: 20px; color: var(--tile); flex: none; }
.qe-tile span { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.2; overflow-wrap: break-word; hyphens: auto; -webkit-hyphens: auto; }
.qe-tile:hover { background: var(--haf-hover); }
.qe-tile:active { transform: scale(.98); }
.qe-tile:disabled { opacity: .5; }
.qe-tile.more, .qe-tile.other { color: var(--haf-text2); font-weight: 400; }
.qe-tile.more::before, .qe-tile.other::before { background: var(--haf-divider); }
.qe-tile.other ha-icon { color: var(--haf-text2); }
.qe-note { width: 100%; }
.qe-who { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; border: 0; background: none; color: var(--haf-text2); cursor: pointer; padding: 6px 0; font-size: 13px; }
.qe-who ha-icon { --mdc-icon-size: 16px; }
.qe-details { display: flex; flex-direction: column; gap: 8px; padding: 10px; border: 1px dashed var(--haf-divider); border-radius: 10px; }
.kiosk .qe-pad button { height: 64px; font-size: 26px; }
.kiosk .qe-tile { min-height: 64px; font-size: 16px; }

/* Einstellungen */
.set-row { display: flex; gap: 8px; align-items: center; padding: 4px 0; }
.set-row input:not([type=color]) { flex: 1; }
.set-row .icon-input { max-width: 180px; }
.inline-form { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.inline-form input { flex: 1; min-width: 120px; }
.confirm-box { margin-top: 12px; padding: 12px; border: 1px solid var(--haf-critical); border-radius: 8px; }
code { font-size: 12px; }

/* Dialog */
.haf-dialog-bg { position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 20; display: flex; align-items: flex-start; justify-content: center; padding: 24px 12px; overflow-y: auto; }
.haf-dialog { background: var(--haf-card); border-radius: var(--haf-radius); padding: 16px 20px 20px; width: 100%; max-width: 640px; box-shadow: 0 12px 40px rgba(0,0,0,.3); }
.haf-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px 12px; }
.haf-form input, .haf-form select { color: var(--haf-text); }
.months { display: flex; flex-wrap: wrap; gap: 4px; }
.months button { border: 1px solid var(--haf-divider); background: var(--haf-card); border-radius: 6px; padding: 6px 8px; cursor: pointer; }
.months button.on { background: var(--haf-accent); color: var(--haf-on-accent); border-color: transparent; }
.list-row { display: flex; align-items: center; gap: 12px; padding: 4px 0; border-bottom: 1px dashed var(--haf-divider); }
.list-row > span:first-child { flex: 1; }

/* Sperre */
.haf-lock { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 32px 16px; }
.haf-lock h2 { margin: 0; font-weight: 500; }
.lock-icon { --mdc-icon-size: 40px; color: var(--haf-text2); }
.pin-dots { display: flex; gap: 14px; margin: 8px 0; }
.pin-dots span { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--haf-text2); }
.pin-dots span.on { background: var(--haf-text); border-color: var(--haf-text); }
.pin-dots.shake { animation: shake .3s; }
@keyframes shake { 25% { transform: translateX(-6px); } 75% { transform: translateX(6px); } }
.pin-pad { display: grid; grid-template-columns: repeat(3, 72px); gap: 12px; margin: 8px 0 16px; }
.pin-pad button { width: 72px; height: 72px; border-radius: 50%; border: 1px solid var(--haf-divider); background: var(--haf-card); font-size: 26px; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.pin-pad button:active { background: var(--haf-hover); }
.kiosk .pin-pad { grid-template-columns: repeat(3, 84px); }
.kiosk .pin-pad button { width: 84px; height: 84px; font-size: 30px; }
.haf-card.quick { width: 100%; max-width: 920px; }

/* Meldungen */
.haf-toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); background: var(--haf-text); color: var(--haf-card); padding: 10px 16px; border-radius: 8px; z-index: 30; box-shadow: 0 4px 16px rgba(0,0,0,.25); max-width: 90vw; display: flex; align-items: center; gap: 16px; }
.toast-action { background: none; border: 0; color: var(--haf-accent); font-weight: 600; cursor: pointer; padding: 6px 4px; text-transform: uppercase; letter-spacing: .03em; filter: brightness(1.3); }
.haf-error, .haf-fatal { color: var(--haf-critical); }
.haf-fatal { display: flex; gap: 12px; padding: 32px 16px; align-items: flex-start; max-width: 600px; margin: 0 auto; }

@media (max-width: 720px) {
  .haf-main, .haf-overview, .haf-items, .haf-tx, .haf-settings { gap: 12px; }
  .haf-main { padding: 12px; }
  .cat-row { grid-template-columns: minmax(100px, 1fr) 80px 70px 52px; }
  .cat-row .cat-bar, .cat-row .avg { display: none; }
  .item-row { grid-template-columns: 1fr 90px; }
  .item-row > .num.muted { display: none; }
  .haf-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .kpi { padding: 10px 12px; }
  .cat-name { white-space: normal; }
  .kpi-value { font-size: 22px; }
  .kpi.main .kpi-value { font-size: 24px; }
  .post { flex-direction: column; gap: 4px; }
  .qe { grid-template-columns: 1fr; gap: 14px; }
  .qe-pad button { height: 52px; }
  .qe-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .post-amount { text-align: left; }
}
`;
