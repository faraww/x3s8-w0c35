# Haushaltsfinanzen für Home Assistant

<img src="custom_components/ha_finance/brand/icon.png" width="96" alt="Icon">

Monatliche Kosten erfassen und über das Jahr nach Bereichen auswerten, lokal in Home Assistant.

- **Posten** (wiederkehrende Kosten, Einnahmen, Umbuchungen) mit Rhythmus, Person (oder Familie) und zahlendem Konto
- **Betragsanpassung** direkt im Panel: neuer Betrag „gilt ab“ einem Monat (mit Historie) oder Korrektur
- **Abweichende Monate** für Nachzahlungen, Gutschriften oder tatsächliche Werte
- **Einzelausgaben** erfassen, auch per Service `ha_finance.ausgabe_erfassen` (Automationen, Assist)
- **Jahresanalyse**: Jahressumme und Hochrechnung, Ø pro Monat, Fixkosten-Anteil, Monatsverlauf, Bereiche mit Vorjahresvergleich, Ausgaben nach Person (Ring, Bereiche je Person, Monatsverlauf je Person), Geldfluss-Bild (Einnahmen → Fix/Variabel/Übrig → Bereiche), Sparquote je Monat, Monats-Tempo (laufender Monat gegen üblichen Verlauf), große Zahlungen voraus mit monatlicher Rücklage, Jahrestabelle mit CSV-Export, Kontenbilanz
- Zwei Zählweisen: **umgelegt** (jährliche Kosten auf 12 Monate verteilt) oder **nach Fälligkeit**
- **Steuer**: Posten und Buchungen als „steuerlich relevant“ kennzeichnen, Ungeprüftes je Kalenderjahr durchgehen, Relevantes als CSV exportieren
- **Kontoimport mit Dubletten-Prüfung** (Befehl `import_transactions`): jede Zeile wird gegen alles bisher Erfasste geprüft, auch gegen gelöschte Buchungen und archivierte Posten
- **Import aus Bildschirmfotos** der Banking-App: Texterkennung im Browser (Tesseract, Deutsch), die Bilder verlassen das Gerät nicht. Mehrere, auch überlappende Fotos werden zusammengeführt; gelesene Zeilen lassen sich vor der Prüfung korrigieren. Per Foto erfasste Buchungen erkennt ein späterer CSV-Import wieder (±3 Tage, gleiche Summe, gleiches Konto) und schlägt Verknüpfen vor
- **Umbuchungen im Import**: eigene Umbuchungen auf einen Umbuchungs-Posten buchen (Ist-Wert im Monat); je Monat zählt nur eine Seite, auch wenn beide Kontoauszüge importiert werden
- **Import aus PDF-Kontoauszügen**: Text mit Position direkt aus dem PDF, eingescannte Seiten per Texterkennung; Soll/Haben-Spalten und nachgestellte Vorzeichen werden erkannt, Anfangs- und Endstand gegen die Summe geprüft
- **Kontoauszüge aus Paperless-ngx**: Dokumente mit dem Schlagwort „Finanzen: Import“ erscheinen im Import unter „Paperless“, danach wird daraus „In Finanzen“; jede Buchung verlinkt ihren Auszug. Voraussetzung: HA-Integration Paperless-ngx und beide Schlagwörter in Paperless
- **Händlerkennung**: „PAYPAL *SPOTIFY“, „Kartenzahlung VISA REWE MARKT 4711“, „SumUp *Bäckerei“ oder „PayPal … Ihr Einkauf bei X“ ergeben den eigentlichen Händler; Lastschriften werden über Gläubiger-ID und Mandatsreferenz als Vertrag erkannt
- **Lernen aus Zuordnungen**: Vorschläge aus der häufigsten bisherigen Zuordnung desselben Vertrags bzw. Händlers, mit Sicherheit (sicher, wahrscheinlich, unsicher); unsichere stehen unter „Zu prüfen“
- **Wiederkehrende Zahlungen**: Abos und Verträge ohne Posten (gleicher Händler oder Vertrag, ähnlicher Betrag, fester Rhythmus) erscheinen unter Posten und lassen sich als Posten anlegen, einem Posten zuordnen oder ausblenden
- **Amazon-Bestellverlauf**: Datenanfrage-ZIP oder CSV einlesen; passende Abbuchungen (Bestellnummer, sonst Betrag und Datum) bekommen die Artikel in die Notiz und wahlweise eine Zuordnung. Es entsteht keine neue Buchung
- **Kontostand abgleichen**: echten Kontostand zu einem Stichtag eintragen; zwischen zwei Ständen rechnet das Modul Einnahmen, Ausgaben und Umbuchungen nach und zeigt die Abweichung je Monat mit den Buchungen
- **Buchung aufteilen**: ein Einkauf auf mehrere Bereiche oder Posten, je Teil mit Betrag, Person und Notiz; antippen im Geldfluss oder in den Buchungslisten
- **Kreditkarten beim Konto**: Karten stehen unter dem Konto, von dem sie abgebucht werden, und zählen beim Kontofilter mit; Abrechnung und Kartenumsätze zählen nicht doppelt
- **Regeln beim Import**: „Regel“ gilt sofort für gleiche Gegenparteien in derselben Liste; am Ende Liste aller Umsätze mit Zuordnung
- **PIN-Schutz** (4 Ziffern, serverseitig geprüft) für geteilte Geräte; im Kiosk-Modus immer aktiv
- Daten in SQLite unter `/config/ha_finance/finance.db` (Teil der HA-Sicherung), Export/Import als JSON

Konzept und Etappen: [docs/KONZEPT.md](docs/KONZEPT.md)

## Installation

**HACS (Custom Repository):** HACS → Integrationen → ⋮ → Benutzerdefinierte Repositories → dieses Repository als *Integration* hinzufügen, installieren, Home Assistant neu starten.

**Manuell:** Ordner `custom_components/ha_finance` nach `/config/custom_components/ha_finance` kopieren und Home Assistant neu starten.

Danach: Einstellungen → Geräte & Dienste → Integration hinzufügen → **Haushaltsfinanzen** → PIN festlegen. In der Seitenleiste erscheint **Finanzen**.

## Einstellungen (Integration → Konfigurieren)

| Option | Bedeutung | Standard |
|---|---|---|
| Benutzer ohne PIN | Diese HA-Benutzer sehen das Sidebar-Panel ohne PIN. Benutzer geteilter Geräte (z. B. Wandtablets) hier **nicht** eintragen. | niemand |
| Entsperrdauer | Wie lange das Sidebar-Panel nach der PIN offen bleibt (gleitend) | 15 min |
| Sperre im Kiosk-Modus | Automatische Sperre nach Inaktivität im Kiosk | 3 min |
| Schnellerfassung ohne PIN | Im Kiosk-Modus Ausgaben erfassen, ohne Beträge zu sehen | aus |
| Beträge als Sensoren | Sensoren für Monat, Jahr, Hochrechnung, Fixkosten. **Für alle HA-Benutzer lesbar.** | aus |
| Neue PIN | PIN ändern | – |

Die PIN schützt vor Blicken auf geteilten Geräten. HA-Administratoren können die Datenbankdatei immer lesen.

## Startdaten

Einstellungen-Tab im Panel → Daten → **Import** (JSON). Der Import ersetzt alle vorhandenen Daten. Alternativ „Mit Standard-Bereichen beginnen“.

## Kiosk-Einbindung

Die App lässt sich in jede eigene Seite oder jedes eigene Panel einhängen (Kiosk-Modus mit PIN):

```js
const status = await hass.callWS({ type: "ha_finance/status", kiosk: true });
const { mountFinance } = await import(new URL(`/ha_finance_static/${status.version}/app.js`, location.origin).href);
const app = mountFinance(element, { hass, kiosk: true }); // app.setHass(hass), app.unmount()
```

Beispiel für einen Vue-Tab: [docs/kiosk/kiosk-finanzen.js](docs/kiosk/kiosk-finanzen.js)

## Service

```yaml
action: ha_finance.ausgabe_erfassen
data:
  betrag: 42.50
  bereich: Auto
  posten: Tanken         # optional: zählt als Ist-Wert auf einen variablen Posten
  person: Kind           # optional, leer = Familie
  konto: Gemeinschaftskonto
  notiz: Tankstelle
```

## Entwicklung

```bash
pip install -r requirements_test.txt
pytest -q

# Panel ohne Home Assistant im Browser testen (echtes Backend, SQLite im Speicher)
python3 tools/devserver.py --import startdaten.json
# http://127.0.0.1:8765/tools/harness.html  (?kiosk=1, ?user=guest, ?dark=1), PIN 1234
```

Das Frontend ist Vue 3 ohne Build-Schritt (`frontend/vendor/vue.esm-browser.prod.js`, MIT-Lizenz). Die Integration liefert es unter einer Versions-URL mit Inhalts-Hash aus, dadurch gibt es keine Cache-Probleme in der Companion-App.
