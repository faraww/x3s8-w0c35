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
.haf-overview, .haf-items, .haf-tx, .haf-settings, .haf-tax { display: flex; flex-direction: column; gap: 16px; }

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
.fixed-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin: 4px 0 6px; }
.fixed-kpis .kpi-value { font-size: 24px; font-weight: 600; }
.fixed-kpis .kpi-sub { color: var(--haf-text2); font-size: 12px; }
.fixed-list { margin-top: 4px; }
.fixed-group { display: grid; grid-template-columns: auto 1fr auto; gap: 8px; align-items: center; padding: 10px 0 4px; font-weight: 500; border-top: 1px solid var(--haf-divider); }
.fixed-row { display: grid; grid-template-columns: 1fr auto; gap: 10px; align-items: center; padding: 5px 0 5px 14px; margin-left: 4px; box-shadow: inset 3px 0 0 var(--cat); border-top: 1px dashed var(--haf-divider); }
.hidden-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 10px; padding: 8px 12px; border-radius: 10px; background: var(--haf-hover); color: var(--haf-text2); font-size: 13px; }
.hidden-bar .chip ha-icon { --mdc-icon-size: 14px; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 16px; border: 1px solid var(--haf-divider); background: var(--card-background-color, #fff); color: var(--haf-text); font: inherit; font-size: 13px; cursor: pointer; }
.chip.off { opacity: .5; text-decoration: line-through; }
.hide-panel { display: flex; flex-direction: column; gap: 8px; padding: 4px 0 12px; }
.hide-panel .chips { display: flex; flex-wrap: wrap; gap: 6px; }
.hide-panel ha-icon { --mdc-icon-size: 14px; }
.item-acts { display: inline-flex; }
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
.haf-chart .col { transition: opacity .15s; }
.haf-chart .col.future { opacity: .42; }
.haf-chart .col.dim { opacity: .3; }
.haf-chart .col.future.dim { opacity: .18; }
.haf-chart .fc-mark rect { fill: none; stroke: var(--haf-text); stroke-width: 1.5; stroke-dasharray: 4 3; }
.haf-chart .fc-mark text { fill: var(--haf-text); font-weight: 600; font-size: 12px; }
.haf-chart .income line { stroke: var(--haf-text); stroke-width: 2; stroke-linecap: round; }
.haf-legend .sw.line { height: 2px; border-radius: 1px; background: var(--haf-text); vertical-align: 4px; }
.tt-income { border-top: 1px solid var(--haf-divider); margin-top: 4px; padding-top: 4px; }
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
.haf-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; color: var(--haf-text2); font-size: 12px; margin-top: 4px; }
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
.cat-items { padding: 4px 6px 10px 24px; display: flex; flex-direction: column; }
.item-row { display: grid; align-items: center; grid-template-columns: 1fr 100px 100px 76px; gap: 10px; padding: 6px 0; border-top: 1px dashed var(--haf-divider); cursor: pointer; }
.item-row:hover { background: var(--haf-hover); }
.item-row.on { background: var(--haf-hover); font-weight: 500; box-shadow: inset 4px 0 0 var(--cat, var(--haf-accent)); padding-left: 10px; border-radius: 8px 8px 0 0; }
.item-edit ha-icon { --mdc-icon-size: 16px; color: var(--haf-text2); }
.haf-chart path.faded { opacity: .22; }
.haf-legend .sw.faded { opacity: .22; }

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
.post { display: flex; flex-wrap: wrap; gap: 12px; padding: 10px 0; border-top: 1px solid var(--haf-divider); }
.post:first-of-type { border-top: 0; }
.post.inactive { opacity: .55; }
.post-main { flex: 1; min-width: 0; cursor: pointer; }
.post-name { font-weight: 500; }
.post-meta { color: var(--haf-text2); font-size: 12px; margin-top: 2px; }
.post-meta .next { color: var(--haf-accent); }
.post-note { color: var(--haf-text2); font-size: 12px; font-style: italic; margin-top: 2px; }
.post-amount { text-align: right; }
.tx-toggle { margin-top: 4px; padding-left: 0; }
.post-tx { flex-basis: 100%; margin: 0 0 4px; padding: 6px 10px 8px 18px; background: var(--haf-hover); box-shadow: inset 4px 0 0 var(--haf-accent); border-radius: 8px; }
.post-tx button.cat-tx-row:hover, .post-tx button.cat-tx-row.open { background: var(--card-background-color, #fff); }
.post-tx .singles-head { margin-top: 10px; border-top: 1px solid var(--haf-divider); padding-top: 8px; }
.take-row { display: grid; grid-template-columns: 52px 1fr auto auto; gap: 10px; align-items: center; padding: 4px 0; border-top: 1px dashed var(--haf-divider); }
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
.haf-lock { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 16px 16px 12px;
  /* Tastengröße folgt der Bildschirmhöhe, damit das ganze Tastenfeld ohne Scrollen sichtbar ist (auch im Panel mit Kopf- und Fußleiste) */
  --pin: clamp(44px, calc((100vh - 380px) / 4.4), 68px); --pin: clamp(44px, calc((100dvh - 380px) / 4.4), 68px); --pin-gap: clamp(8px, calc(var(--pin) / 6), 12px); }
.haf-lock h2 { margin: 0; font-weight: 500; }
.lock-icon { --mdc-icon-size: 32px; color: var(--haf-text2); }
.pin-dots { display: flex; gap: 14px; margin: 4px 0; }
.pin-dots span { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--haf-text2); }
.pin-dots span.on { background: var(--haf-text); border-color: var(--haf-text); }
.pin-dots.shake { animation: shake .3s; }
@keyframes shake { 25% { transform: translateX(-6px); } 75% { transform: translateX(6px); } }
.pin-pad { display: grid; grid-template-columns: repeat(3, var(--pin, 68px)); gap: var(--pin-gap, 12px); margin: 6px 0 8px; }
.pin-pad button { width: var(--pin, 68px); height: var(--pin, 68px); border-radius: 50%; border: 1px solid var(--haf-divider); background: var(--haf-card); font-size: calc(var(--pin, 68px) * .36); cursor: pointer; display: flex; align-items: center; justify-content: center; }
.pin-pad button:active { background: var(--haf-hover); }
.kiosk .haf-lock { --pin: clamp(48px, calc((100vh - 380px) / 4.4), 76px); --pin: clamp(48px, calc((100dvh - 380px) / 4.4), 76px); }
.haf-card.quick { width: 100%; max-width: 920px; }

/* Meldungen */
.haf-toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); background: var(--haf-text); color: var(--haf-card); padding: 10px 16px; border-radius: 8px; z-index: 30; box-shadow: 0 4px 16px rgba(0,0,0,.25); max-width: 90vw; display: flex; align-items: center; gap: 16px; }
.toast-action { background: none; border: 0; color: var(--haf-accent); font-weight: 600; cursor: pointer; padding: 6px 4px; text-transform: uppercase; letter-spacing: .03em; filter: brightness(1.3); }
.haf-error, .haf-fatal { color: var(--haf-critical); }
.haf-fatal { display: flex; gap: 12px; padding: 32px 16px; align-items: flex-start; max-width: 600px; margin: 0 auto; }

/* Filterzeile unter den Reitern */
.haf-filters { width: 100%; max-width: 1200px; margin: 0 auto; padding: 12px 16px 0; }
.filter-chip { display: none; align-items: center; gap: 8px; width: 100%; border: 1px solid var(--haf-divider); border-radius: 18px; background: var(--haf-card); padding: 7px 12px; cursor: pointer; text-align: left; }
.filter-chip span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.filter-chip ha-icon { --mdc-icon-size: 18px; color: var(--haf-text2); }
.filter-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.narrow .filter-chip { display: flex; }
.narrow .filter-row { display: none; padding-top: 10px; }
.narrow .haf-filters.open .filter-row { display: flex; }
.narrow .filter-row select { flex: 1; min-width: 130px; }

/* auf- und zuklappbare Karten */
header.fold { cursor: pointer; user-select: none; }
.haf-card > header.fold.shut, .haf-card > header.fold:last-child { margin-bottom: 0; }
header.fold h2 ha-icon { color: var(--haf-text2); margin-left: -4px; }
.count { font-weight: 400; font-size: 13px; }

/* Konten */
.acc-row { display: grid; grid-template-columns: minmax(120px, 1fr) 2fr auto; gap: 4px 16px; align-items: center; padding: 10px 0; border-top: 1px solid var(--haf-divider); }
.acc-row:first-child { border-top: 0; }
.acc-name { font-weight: 500; }
.acc-parts { display: flex; flex-wrap: wrap; gap: 2px 14px; font-size: 13px; }
.acc-balance ha-icon { --mdc-icon-size: 16px; vertical-align: -3px; margin-right: 4px; }
.acc-balance .small { font-weight: 400; }

/* Prognose-Zeilen */
.fc-line { margin: 0 0 12px; }
.fc-head, .fc-row { display: flex; justify-content: space-between; gap: 12px; align-items: center; }
.fc-head { padding: 0 4px 4px; }
.fc-row { padding: 9px 4px; border-top: 1px solid var(--haf-divider); cursor: pointer; }
.fc-row:hover, .fc-row.open { background: var(--haf-hover); }
.fc-name { display: flex; align-items: center; gap: 8px; min-width: 0; }
.fc-row .delta { margin-left: 6px; }
.fc-detail { display: flex; flex-wrap: wrap; gap: 6px 18px; align-items: center; padding: 8px 4px 12px 22px; font-size: 13px; color: var(--haf-text2); background: var(--haf-hover); }

/* Fälligkeit direkt zuordnen */
.due-chips { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-top: 6px; cursor: default; }
.due-chips button { border: 1px solid var(--haf-divider); background: var(--haf-card); border-radius: 12px; padding: 4px 9px; font-size: 12px; cursor: pointer; min-height: 28px; }
.due-chips button:hover { border-color: var(--haf-accent); color: var(--haf-accent); }
.tag.cash { background: color-mix(in srgb, var(--haf-good) 16%, transparent); color: var(--haf-good); }
.tag.tax { background: color-mix(in srgb, var(--haf-accent) 14%, transparent); color: var(--haf-accent); }

/* Buchungsliste nach Tagen */
.tx-day { display: flex; justify-content: space-between; gap: 12px; padding: 12px 0 4px; color: var(--haf-text2); font-size: 12px; font-weight: 500; border-bottom: 1px solid var(--haf-divider); }
button.tx-row { width: 100%; border: 0; border-top: 0; border-bottom: 1px solid var(--haf-divider); background: none; text-align: left; cursor: pointer; padding: 7px 0; min-height: 40px; }
button.tx-row:hover { background: var(--haf-hover); }
.row-edit { --mdc-icon-size: 18px; color: var(--haf-text2); opacity: .55; }
button.cat-tx-row:hover .row-edit, button.tx-row:hover .row-edit, .open .row-edit { opacity: 1; color: var(--haf-accent); }
.tx-main { display: flex; flex-direction: column; }
.tx-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tx-sub { color: var(--haf-text2); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tx-tax { --mdc-icon-size: 16px; color: var(--haf-accent); }

/* Steuer */
.tax-sum { margin: 0 0 6px; }
.tax-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--haf-divider); }
.yn { display: flex; gap: 6px; flex: none; }
.yn .btn { min-width: 56px; justify-content: center; }
.haf-tax p ha-icon { vertical-align: -4px; color: var(--haf-good); }

/* Erfassen von überall */
.haf-fab { position: fixed; right: 20px; bottom: 20px; z-index: 10; width: 56px; height: 56px; border-radius: 50%; border: 0; cursor: pointer; background: var(--haf-accent); color: var(--haf-on-accent); box-shadow: 0 4px 14px rgba(0,0,0,.3); display: flex; align-items: center; justify-content: center; }
.haf-fab ha-icon { --mdc-icon-size: 28px; }
.haf-dialog.wide { max-width: 920px; }
.haf-main { padding-bottom: 88px; }

/* Monat, Aufgaben, Ring */
.month-hero .mh-top { display: flex; justify-content: space-between; gap: 12px; }
.mh-value { font-size: 32px; font-weight: 600; letter-spacing: -0.01em; margin: 2px 0 10px; }
.mh-bar { height: 10px; border-radius: 5px; background: var(--haf-hover); overflow: hidden; }
.mh-bar span { display: block; height: 100%; border-radius: 5px; background: var(--haf-accent); }
.mh-bar span.over { background: var(--haf-warn); }
.tasks .task { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 4px; border: 0; border-top: 1px solid var(--haf-divider); background: none; cursor: pointer; text-align: left; }
.tasks .task:hover { background: var(--haf-hover); }
.tasks .task span { flex: 1; }
.tasks .task ha-icon { color: var(--haf-text2); }
.cats-wrap { display: grid; grid-template-columns: 240px 1fr; gap: 24px; align-items: center; }
.haf-donut svg { width: 100%; max-width: 240px; display: block; margin: 0 auto; }
.haf-donut path { transition: opacity .15s; stroke: var(--haf-card); stroke-width: 1; }
.haf-donut path.pick { cursor: pointer; }
.haf-donut path.dim { opacity: .35; }
.haf-donut text { pointer-events: none; }
.haf-donut .d-label { fill: var(--haf-text2); font-size: 12px; }
.haf-donut .d-value { fill: var(--haf-text); font-size: 22px; font-weight: 600; }
.cat-row { grid-template-columns: minmax(120px, 1fr) 90px 80px 56px 64px; }
/* Geldfluss */
.flow { position: relative; }
.flow svg { display: block; overflow: visible; max-width: 100%; }
.flow .ribbon { opacity: .38; transition: opacity .15s; }
.flow .ribbon { cursor: pointer; }
.flow .ribbon:hover { opacity: .6; }
.flow .ribbon.dim { opacity: .07; }
.flow .ribbon.hot { opacity: .72; }
.flow .node { cursor: pointer; transition: opacity .15s; }
.flow .node.dim, .flow text.dim { opacity: .3; }
.flow .node.on rect:first-child { stroke: var(--haf-text); stroke-width: 1.5; }
.flow-trace { margin-top: 10px; padding: 10px 12px; border-radius: 12px; background: var(--haf-hover); display: flex; flex-direction: column; gap: 6px; }
.ft-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ft-head .num { margin-right: auto; }
.ft-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; }
.ft-row .chip { cursor: default; }
.ft-tx-toggle { display: flex; align-items: center; gap: 6px; align-self: flex-start; border: 0; background: none; color: var(--haf-accent); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; padding: 4px 0; }
.ft-tx-toggle ha-icon { --mdc-icon-size: 18px; }
.ft-tx-toggle .muted { font-weight: 400; margin-left: 4px; }
.ft-tx { margin-top: 0; }
.flow text { fill: var(--haf-text); font-size: 12px; pointer-events: none; }
.flow .f-name { font-weight: 500; }
.flow .f-val { fill: var(--haf-text2); font-size: 11px; font-variant-numeric: tabular-nums; }
.flow .f-mid { paint-order: stroke; stroke: var(--haf-card); stroke-width: 3px; stroke-linejoin: round; }
.flow-hint { margin: 8px 0 0; }
.flow-accounts { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 10px; }
.flow-accounts .chip:disabled { cursor: default; color: var(--haf-text); }
.ft-groups { display: flex; flex-direction: column; gap: 2px; margin: 6px 0 12px; }
.ft-groups > .row { flex-wrap: wrap; margin-bottom: 4px; }
.ft-group { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 2px 10px; align-items: baseline; width: 100%; padding: 6px 8px; border: 0; border-radius: 8px; background: none; text-align: left; cursor: pointer; }
.ft-group:hover, .ft-group.on { background: var(--haf-hover); }
.ft-group.off { opacity: .5; }
.ft-g-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ft-g-bar { grid-column: 1 / -1; height: 6px; border-radius: 3px; background: var(--haf-hover); overflow: hidden; }
.ft-g-bar span { display: block; height: 100%; border-radius: 3px; }
/* Buchungsfenster */
.txd form { display: flex; flex-direction: column; gap: 12px; }
.txd h2 { overflow-wrap: anywhere; flex: 1; min-width: 0; }
.txd > header { flex-wrap: nowrap; }
.txd-top { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; }
.txd-amount { font-size: 26px; font-weight: 600; }
.txd .haf-form input, .txd .haf-form select { font-size: 15px; }
.txd-mode { align-self: flex-start; }
.txd-target { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.txd-target > select { width: 100%; }
.txd-bar { display: flex; gap: 2px; height: 10px; border-radius: 5px; overflow: hidden; background: var(--haf-hover); }
.txd-bar span { flex: 0 1 0; min-width: 0; }
.txd-part { display: grid; grid-template-columns: minmax(0, 1fr) 110px 36px; gap: 6px 8px; align-items: start; padding: 10px 0 10px 12px; box-shadow: inset 4px 0 0 var(--cat); border-bottom: 1px solid var(--haf-divider); }
.txd-part .amount { width: 100%; text-align: right; }
.txd-rest { padding: 8px 10px; }
.txd-part > select { grid-column: 2 / -1; grid-row: 2; }
.txd-part .txd-note { grid-column: 1; grid-row: 2; }
.tx-more { margin-top: 6px; color: var(--haf-text); }
.tx-more ha-icon { --mdc-icon-size: 16px; }
.acc-row.card { padding-left: 18px; border-top-style: dashed; }
.acc-row.card .acc-name { font-weight: 400; }
.set-row.card { padding-left: 18px; }
/* schmal: Name und Löschen oben, Art, Konto und Inhaber darunter */
.narrow .set-row.account { flex-wrap: wrap; }
.narrow .set-row.account > input:first-child { flex: 1 1 calc(100% - 52px); }
.narrow .set-row.account > .btn { order: 1; }
.narrow .set-row.account > :not(:first-child):not(.btn) { order: 2; flex: 1 1 90px; min-width: 0; width: auto; }
/* Sparquote */
.sv-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 8px; }
.sv-kpis .kpi-value { font-size: 24px; }
.sv-good { color: var(--haf-good); fill: var(--haf-good); }
.sv-warn { color: var(--haf-warn); fill: var(--haf-warn); }
.sv-bad { color: var(--haf-critical); fill: var(--haf-critical); }
.sv-chart .sv-bar { cursor: pointer; }
.sv-chart rect.future { opacity: .4; }
.sv-chart .sv-bar.sel rect:not([fill]) { stroke: var(--haf-text); stroke-width: 1.5; }
.sv-chart text.sv-val { font-size: 10px; fill: var(--haf-text2); }
.sv-chart text.current { fill: var(--haf-accent); font-weight: 700; }
.sv-avg { stroke: var(--haf-text2); stroke-dasharray: 4 4; stroke-width: 1; }
/* Monats-Tempo */
.pace { margin-top: 12px; }
.pace-head { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; font-size: 13px; margin-bottom: 4px; }
.pace-typ { fill: none; stroke: var(--haf-text2); stroke-width: 1.5; stroke-dasharray: 5 4; }
.pace-now { fill: none; stroke: var(--haf-accent); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
.pace-area { fill: color-mix(in srgb, var(--haf-accent) 16%, transparent); stroke: none; }
.pace-dot { fill: var(--haf-accent); stroke: var(--haf-card); stroke-width: 2; }
.pace-exp { stroke: var(--haf-warn); stroke-dasharray: 2 4; stroke-width: 1.2; }
.haf-chart text.pace-exp-l { fill: var(--haf-warn); font-size: 11px; }
.pace-sw-typ { background: none !important; border-top: 2px dashed var(--haf-text2); height: 0 !important; vertical-align: 3px !important; }
/* Große Zahlungen voraus */
.up-top { display: grid; grid-template-columns: minmax(180px, 240px) 1fr; gap: 20px; align-items: end; }
.up-bars { position: relative; display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; height: 150px; padding-top: 4px; }
.up-col { display: flex; flex-direction: column; align-items: center; gap: 4px; border: 0; background: none; cursor: pointer; padding: 0; min-width: 0; border-radius: 8px; }
.up-col.on { background: var(--haf-hover); }
.up-col.none { cursor: default; }
.up-val { font-size: 11px; color: var(--haf-text2); font-variant-numeric: tabular-nums; min-height: 14px; white-space: nowrap; }
.up-bar { position: relative; flex: 1; width: calc(100% + 8px); display: flex; align-items: flex-end; justify-content: center; }
.up-res { position: absolute; left: 0; right: 0; height: 0; border-top: 1.5px dashed var(--haf-good); pointer-events: none; }
.up-legend i { display: inline-block; width: 18px; border-top: 1.5px dashed var(--haf-good); vertical-align: 3px; margin-right: 6px; }
.up-bar span { display: block; width: 60%; max-width: 40px; border-radius: 4px 4px 0 0; background: color-mix(in srgb, var(--haf-accent) 70%, var(--haf-card)); min-height: 0; }
.up-bar span.over { background: var(--haf-accent); }
.up-m { font-size: 12px; color: var(--haf-text2); }
.up-list { margin-top: 10px; }
.up-month { display: flex; justify-content: space-between; padding: 8px 0 4px; border-top: 1px solid var(--haf-divider); font-weight: 500; }
.up-row { display: grid; grid-template-columns: 1fr auto 90px; gap: 10px; align-items: center; padding: 5px 0 5px 4px; border-top: 1px dashed var(--haf-divider); }
.tag.paid { background: color-mix(in srgb, var(--haf-good) 20%, transparent); color: var(--haf-text); }
/* Posten nach Person */
.person-chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.person-chip { display: flex; flex-direction: column; gap: 4px; align-items: stretch; text-align: left; padding: 10px 12px; cursor: pointer;
  background: var(--haf-card); border: 1px solid var(--ha-card-border-color, var(--haf-divider)); border-radius: var(--haf-radius); color: var(--haf-text); transition: opacity .15s; }
.person-chip:hover { background: color-mix(in srgb, var(--haf-text) 4%, var(--haf-card)); }
.person-chip.on { border-color: var(--haf-accent); box-shadow: inset 0 0 0 1px var(--haf-accent); }
.person-chip.off { opacity: .5; }
.pc-top { display: flex; align-items: center; gap: 6px; font-weight: 500; }
.pc-top .count { margin-left: auto; font-size: 12px; font-weight: 400; }
.pc-val { font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
.pc-val .muted { font-size: 12px; font-weight: 400; }
.pc-bar { height: 6px; border-radius: 3px; background: var(--haf-hover); overflow: hidden; }
.pc-bar span { display: block; height: 100%; border-radius: 3px; }
.post-person { display: inline-flex; align-items: center; gap: 5px; }
.post-person .dot { width: 8px; height: 8px; }
.tag.cat-tag { display: inline-flex; align-items: center; gap: 4px; }
.tag.cat-tag .dot { width: 7px; height: 7px; }
/* Ausgaben nach Person */
.person-row .p-stack { grid-column: 1 / -1; display: flex; gap: 2px; height: 8px; margin: 2px 0 2px 18px; }
.person-row .p-stack span { display: block; height: 100%; border-radius: 3px; min-width: 2px; }
.person-row.filtered .cat-name { font-weight: 600; }
.person-row.filtered .cat-name::after { content: "Filter"; font-size: 11px; font-weight: 400; padding: 1px 6px; border-radius: 8px; background: color-mix(in srgb, var(--haf-accent) 18%, transparent); color: var(--haf-text); }
.p-items { display: flex; flex-direction: column; box-shadow: inset 3px 0 0 var(--cat, var(--haf-accent)); padding-left: 18px; }
.p-cat { display: grid; grid-template-columns: minmax(110px, 1fr) 1.4fr 80px 52px; gap: 10px; align-items: center; padding: 5px 0; border-top: 1px dashed var(--haf-divider); }
.p-cat:first-child { border-top: 0; }
.p-bar { height: 8px; background: var(--haf-hover); border-radius: 4px; overflow: hidden; }
.p-bar span { display: block; height: 100%; border-radius: 4px; }
.p-foot { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding-top: 6px; border-top: 1px solid var(--haf-divider); }
.outside { margin: 12px 0 0; }
.month-pick { display: flex; align-items: center; }
.month-pick select { min-width: 130px; }
.haf-chart .xlabels text.sel { fill: var(--haf-accent); font-weight: 700; }
.cat-tx { margin-top: 8px; border-top: 1px solid var(--haf-divider); padding-top: 6px; }
.cat-tx.nested { margin: 0 0 10px; padding: 4px 10px 8px 22px; border-top: 0; background: var(--haf-hover); box-shadow: inset 4px 0 0 var(--cat, var(--haf-accent)); border-radius: 0 0 8px 8px; }
.cat-tx.nested .cat-tx-head { color: var(--haf-text); }
.cat-tx.nested button.cat-tx-row:hover, .cat-tx.nested button.cat-tx-row.open { background: var(--card-background-color, #fff); }
.cat-tx-head { display: flex; justify-content: space-between; gap: 10px; color: var(--haf-text2); font-size: 12px; font-weight: 500; padding: 4px 0; }
.cat-tx-row { display: grid; grid-template-columns: 52px 1fr auto auto; gap: 10px; align-items: center; width: 100%; border: 0; border-top: 1px dashed var(--haf-divider); background: none; text-align: left; cursor: pointer; padding: 6px 0; }
button.cat-tx-row:hover, button.cat-tx-row.open { background: var(--haf-hover); }
.cat-tx-detail { padding: 4px 0 8px 62px; overflow-wrap: anywhere; }
.ring-col { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.ring-hint { margin: 0; text-align: center; }
.drill { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--haf-divider); }
.drill header { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 6px; }
.drill h3 { margin: 0; font-size: 14px; font-weight: 600; }
.drill-row { display: grid; grid-template-columns: 56px 1fr auto; gap: 10px; padding: 6px 0; border-top: 1px dashed var(--haf-divider); align-items: center; }
.haf-embedded > header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; }
.haf-embedded h2 { font-size: 14px; }
.acc-import { padding: 0 0 8px 4px; }
.acc-import ha-icon, .tx-imports ha-icon { --mdc-icon-size: 16px; vertical-align: -3px; margin-right: 4px; }
.tx-search { width: 100%; margin-bottom: 8px; }
.tx-imports { margin: 0 0 4px; }
button.tx-row.open { background: var(--haf-hover); }
.tx-inline { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 8px 4px 10px 20px; background: var(--haf-hover); border-bottom: 1px solid var(--haf-divider); }
.tx-inline select { flex: 1; min-width: 200px; max-width: 420px; }
.tx-assign { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 220px; max-width: 520px; margin-top: 6px; color: var(--primary-text-color); }
.tx-assign select, .tx-assign input:not([type=checkbox]) { width: 100%; box-sizing: border-box; }
.tx-new { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.tx-new input, .tx-new select { flex: 1 1 160px; }
.tx-same { display: flex; gap: 6px; align-items: center; color: var(--secondary-text-color); }
.tx-note { flex-basis: 100%; overflow-wrap: anywhere; }

/* Kontoimport */
.haf-dialog.import { max-width: 860px; }
.haf-dialog.import details.cols { margin: 8px 0; }
.haf-table.sample td { font-size: 13px; }
.ellipsis { max-width: 360px; overflow: hidden; text-overflow: ellipsis; }
.imp-sum { display: flex; flex-wrap: wrap; gap: 4px 18px; margin-bottom: 10px; }
.imp-tools { margin-bottom: 8px; }
.imp-list { max-height: 60vh; overflow-y: auto; border-top: 1px solid var(--haf-divider); }
.imp-row { padding: 8px 4px; border-bottom: 1px solid var(--haf-divider); }
.imp-row.open { background: color-mix(in srgb, var(--haf-warn) 8%, transparent); }
.imp-row.dup { opacity: .6; }
.bal-acc { border-top: 1px solid var(--haf-divider); }
.bal-head { display: flex; align-items: center; gap: 10px; width: 100%; border: 0; background: none; text-align: left; color: inherit; font: inherit; padding: 10px 2px; cursor: pointer; }
.bal-head .tx-main { flex: 1; min-width: 0; }
.bal-head ha-icon { --mdc-icon-size: 18px; color: var(--haf-text2); }
.bal-diff { font-weight: 600; white-space: nowrap; padding: 1px 8px; border-radius: 999px; font-size: 13px; }
.bal-diff.good { color: var(--haf-good); background: color-mix(in srgb, var(--haf-good) 12%, transparent); }
.bal-diff.bad { color: var(--haf-critical, #db4437); background: color-mix(in srgb, var(--haf-critical, #db4437) 12%, transparent); }
.bal-body { padding: 0 2px 10px; display: flex; flex-direction: column; gap: 10px; }
.bal-sum { display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
.bal-months { width: 100%; font-size: 13px; margin-top: 6px; }
.bal-months td, .bal-months th { padding: 4px 6px; }
.bal-moves { padding: 4px 0 8px !important; }
.bal-move { display: grid; grid-template-columns: 52px 1fr auto; gap: 8px; align-items: center; padding: 4px 6px; border-top: 1px dashed var(--haf-divider); }
.bal-list { display: flex; flex-wrap: wrap; gap: 6px; }
.bal-list .chip { display: inline-flex; align-items: center; gap: 4px; }
.bal-list .btn.icon { --mdc-icon-size: 14px; padding: 0; min-width: 0; height: auto; }
.bal-form { margin-top: 10px; flex-wrap: wrap; }
.bal-form input[type=date] { flex: 0 0 auto; }
@media (max-width: 520px) {
  .bal-months th:nth-child(2), .bal-months td:nth-child(2), .bal-months th:nth-child(4), .bal-months td:nth-child(4) { display: none; }
  .bal-months td, .bal-months th { padding: 4px 3px; }
  .bal-move { grid-template-columns: 44px 1fr auto; padding: 4px 2px; }
}
.rec-row { padding: 10px 4px; border-top: 1px solid var(--haf-divider); }
.rec-head { display: flex; gap: 10px; align-items: baseline; }
.rec-head .tx-main { flex: 1; min-width: 0; }
.rec-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; align-items: center; }
.rec-actions .grow { flex: 1 1 160px; min-width: 0; }
.rec-actions select { flex: 0 1 auto; max-width: 100%; }
.imp-amazon .imp-head .check { margin-right: 6px; }
.imp-row.unsure { box-shadow: inset 3px 0 0 color-mix(in srgb, var(--haf-warn) 70%, transparent); }
.imp-conf { display: inline-block; padding: 0 7px; margin-right: 4px; border-radius: 999px; font-size: .78rem; line-height: 1.5;
  border: 1px solid var(--haf-divider); }
.imp-conf.sicher { color: var(--haf-good, #2e7d32); border-color: color-mix(in srgb, var(--haf-good, #2e7d32) 45%, transparent); }
.imp-conf.unsicher { color: var(--haf-warn); border-color: color-mix(in srgb, var(--haf-warn) 50%, transparent); }
.imp-head { display: flex; gap: 12px; align-items: center; }
.imp-head .tx-main { flex: 1; min-width: 0; }
.imp-choice { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; margin-top: 6px; }
.imp-choice select { flex: 1; min-width: 200px; max-width: 460px; }
.imp-note { margin-top: 4px; }
.imp-foot { margin-top: 12px; }
.imp-source { margin-bottom: 10px; display: flex; max-width: 100%; }
.imp-source button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: 1 1 auto; min-width: 0; }
@media (max-width: 520px) {
  .imp-source button { padding-left: 4px; padding-right: 4px; font-size: 13px; }
  .imp-source ha-icon { display: none; }
}
.imp-source ha-icon { --mdc-icon-size: 18px; }
.imp-pick { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; }
.imp-docs { display: flex; flex-direction: column; gap: 6px; max-height: 32vh; overflow-y: auto; }
.imp-docs > * { flex-shrink: 0; }
.imp-doc { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; }
.imp-doc .ellipsis { flex: 1; min-width: 0; }
.imp-doc.on { outline: 2px solid var(--primary-color); outline-offset: -2px; }
.txd-doc { display: flex; align-items: center; gap: 6px; margin: 4px 0; overflow-wrap: anywhere; }
.imp-pick.disabled { opacity: .5; pointer-events: none; }
.imp-progress { display: flex; flex-direction: column; gap: 4px; margin: 8px 0; }
.imp-progress .bar { height: 4px; border-radius: 2px; background: var(--haf-divider); overflow: hidden; }
.imp-progress .bar span { display: block; height: 100%; background: var(--haf-accent); transition: width .3s; }
.imp-ocr { max-height: 52vh; overflow-y: auto; border-top: 1px solid var(--haf-divider); }
.imp-ocr-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 6px 4px; border-bottom: 1px solid var(--haf-divider); }
.imp-ocr-row.unsure, .imp-ocr-row.open { background: color-mix(in srgb, var(--haf-warn) 10%, transparent); }
.imp-ocr-row input[type="date"] { width: 9.5em; }
.imp-ocr-row input.grow { flex: 1 1 140px; min-width: 0; }
.imp-ocr-row input.amount { width: 6.5em; text-align: right; font-variant-numeric: tabular-nums; }
.imp-ocr-row .sign { font-weight: 700; font-size: 18px; color: var(--haf-text2); }
.imp-ocr-row .sign.income { color: var(--haf-good); }
.imp-ocr-note { flex-basis: 100%; padding-left: 2px; overflow-wrap: anywhere; }
.ok { color: var(--haf-good); vertical-align: -4px; }
.iban-input { max-width: 230px; font-variant-numeric: tabular-nums; }

@media (max-width: 720px) {
  .imp-ocr-row input.grow { flex-basis: 100%; order: -1; }
  .imp-ocr-row input[type="date"] { flex: 1 1 0; width: auto; min-width: 0; }
  .imp-ocr-row input.amount { width: 5.6em; }
  .imp-ocr-row .btn.icon { width: 34px; padding-left: 0; padding-right: 0; justify-content: center; }
  .cats-wrap { grid-template-columns: 1fr; gap: 8px; }
  .up-top { grid-template-columns: 1fr; gap: 10px; }
  .up-row { grid-template-columns: 1fr 80px; }
  .up-row > .muted { display: none; }
  .p-cat { grid-template-columns: minmax(0, 1fr) auto 44px; }
  .p-cat .p-bar { display: none; }
  .haf-donut svg { max-width: 200px; }
  .cat-row { grid-template-columns: 1fr auto auto auto; grid-template-areas: "name share total delta"; gap: 4px 10px; }
  .cat-row .cat-name { grid-area: name; white-space: normal; }
  .cat-row .strong { grid-area: total; }
  .cat-row .delta { grid-area: delta; min-width: 62px; }
  .cat-row .share { grid-area: share; font-size: 12px; }
  .cat-head { display: none; }
  .acc-row { grid-template-columns: 1fr auto; }
  .acc-parts { grid-column: 1 / -1; grid-row: 2; }
  .fc-detail { padding-left: 12px; }
  .haf-legend { font-size: 11px; }
  .haf-main, .haf-overview, .haf-items, .haf-tx, .haf-settings { gap: 12px; }
  .haf-main { padding: 12px; }
  .cat-row .avg { display: none; }
  .item-row { grid-template-columns: 1fr 90px 76px; }
  .item-row > .num.muted { display: none; }
  .haf-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .kpi { padding: 10px 12px; }
  .kpi-value { font-size: 22px; }
  .kpi.main .kpi-value { font-size: 24px; }
  .post { flex-direction: column; gap: 4px; }
  .qe { grid-template-columns: 1fr; gap: 14px; }
  .qe-pad button { height: 52px; }
  .qe-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .post-amount { text-align: left; }
}
`;
