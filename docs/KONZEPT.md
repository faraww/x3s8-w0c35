# Haushaltsfinanzen – Konzept

Stand: 30.11.2026. Etappe 1 ist umgesetzt (siehe „Umsetzung Etappe 1“ am Ende).

## Ziel

Im Mittelpunkt stehen zwei Dinge:

1. **Monatliche Kosten erfassen:** wiederkehrende Kosten einmal anlegen, einzelne Ausgaben schnell nachtragen.
2. **Jahresanalyse:** Welche Summe kommt über das Jahr zusammen, und wie verteilt sie sich auf die Bereiche (Wohnen, Energie, Versicherungen, Mobilität …)?

Später dazu: Einnahmen, Verträge mit Kündigungsfristen, CSV-Import von Kontoumsätzen, Aufteilung zwischen Personen, Belege.

Bewusst **nicht** im Umfang: Budgets, Investments/Depots, Mehrwährung, KI-Kategorisierung, Banksynchronisation per FinTS/Open Banking.

## Erfassung

### Bereiche und Kategorien

Zwei Ebenen: **Bereich › Kategorie**, z. B. Energie › Strom, Energie › Gas. Die Analyse fasst auf Bereichsebene zusammen und lässt sich bis zur Kategorie aufklappen.

Startvorschlag (frei änderbar):

| Bereich | Kategorien (Beispiele) |
|---|---|
| Wohnen | Miete/Kredit, Nebenkosten, Grundsteuer, Instandhaltung |
| Energie | Strom, Gas/Wärme, Wasser |
| Versicherungen | Haftpflicht, Hausrat, Wohngebäude, Kfz, Leben/BU |
| Mobilität | Kraftstoff/Laden, Werkstatt, Kfz-Steuer, ÖPNV |
| Kommunikation & Medien | Internet, Mobilfunk, Streaming, Rundfunkbeitrag |
| Lebensmittel & Haushalt | Einkauf, Drogerie, Haushaltsgeräte |
| Gesundheit | Apotheke, Zuzahlungen, Sport |
| Freizeit & Urlaub | Urlaub, Hobbys, Ausgehen, Geschenke |
| Sonstiges | alles Übrige |

### Wiederkehrende Kosten

Einmal angelegt, erzeugen sie die Monatswerte automatisch, ohne Abhaken:

- Name, Kategorie, Betrag, Rhythmus (monatlich, quartalsweise, halbjährlich, jährlich, frei wählbare Monate), Fälligkeitsmonat/-tag, Beginn, optional Ende.
- **Betragshistorie mit „gültig ab“:** Steigt der Stromabschlag im Juli, stimmt die Jahressumme trotzdem (Januar bis Juni alter Betrag, ab Juli neuer).
- Abweichung für einen einzelnen Monat möglich (z. B. Nachzahlung oder Gutschrift).

### Einzelne Ausgaben

Datum, Betrag, Kategorie, Notiz. Schnell erfassbar im Panel, per Service (Automation, Assist) oder später per CSV-Import.

## Jahresanalyse

| Ansicht | Inhalt |
|---|---|
| Kennzahlen | Jahressumme bisher, Hochrechnung aufs Jahr, Durchschnitt pro Monat, Anteil Fixkosten/variabel |
| Monatsverlauf | Gestapelte Balken je Monat nach Bereich |
| Bereiche | Rangliste der Bereiche mit Summe und Anteil, aufklappbar bis zur Kategorie und zu den einzelnen Posten |
| Vorjahresvergleich | Je Bereich: dieses Jahr gegen Vorjahr, Differenz in € und % |
| Tabelle | Bereiche × Monate wie eine Tabellenkalkulation, mit Zeilen- und Spaltensummen; CSV-Export |

Zwei Zählweisen umschaltbar:

- **Nach Fälligkeit:** Die Kfz-Versicherung zählt komplett im Januar.
- **Auf Monate umgelegt:** Jährliche und quartalsweise Kosten werden gleichmäßig verteilt. Das zeigt, was ein Monat „wirklich“ kostet.

**Hochrechnung:** Vergangene Monate mit den erfassten Werten, künftige Monate mit den wiederkehrenden Kosten plus dem Durchschnitt der bisherigen variablen Ausgaben.

## Architektur

```
custom_components/ha_finance/
  __init__.py          Setup, Laufzeitobjekte, Panel anmelden
  manifest.json        Domain ha_finance, config_flow, keine Fremdpakete
  config_flow.py       Einrichtung über die UI
  db.py                SQLite-Zugriff, Migrationen über PRAGMA user_version
  analysis.py          Jahres- und Monatsauswertung, Umlage, Hochrechnung
  websocket_api.py     Schnittstelle für das Panel (ha_finance/...)
  services.py/.yaml    Services für Automationen und Assist
  sensor.py            Kennzahlen als Entitäten
  frontend/            Panel: Vue 3 ohne Build-Schritt
hacs.json
tests/
```

- **Speicher:** SQLite unter `/config/ha_finance/finance.db`, landet damit automatisch im HA-Backup. Beträge immer als ganze Cent (`INTEGER`), nie als Kommazahl. Datenbankzugriffe laufen im Executor, nicht im Event-Loop.
- **Panel:** Sidebar-Eintrag „Finanzen“. Die Integration liefert das Panel selbst unter versionierter URL mit `Cache-Control: no-store` aus (kein FTP-Upload, kein Cache-Problem der Companion-App). Zugriff nur für freigegebene HA-Benutzer, nicht für die Benutzer der Wandtablets. Diagramme als eigenes SVG, ohne Fremdbibliothek.
- **Verteilung:** HACS (Custom Repository) oder Kopie nach `/config/custom_components/ha_finance`.

## Datenmodell

| Tabelle | Inhalt |
|---|---|
| `bereiche` | Name, Symbol, Farbe, Reihenfolge |
| `kategorien` | Bereich, Name, Typ Ausgabe/Einnahme |
| `posten` | Wiederkehrende Kosten: Name, Kategorie, Rhythmus, Monate, Fälligkeitstag, Beginn, Ende, Notiz |
| `posten_betraege` | Betragshistorie: Posten, gültig ab, Betrag (Cent) |
| `posten_abweichungen` | Abweichender Betrag für einen einzelnen Monat |
| `buchungen` | Einzelne Ausgaben/Einnahmen: Datum, Betrag (Cent), Kategorie, Notiz, Quelle (manuell/Service/Import), optional Bezug auf Posten |
| `einstellungen`, `protokoll` | Einstellungen; Änderungsprotokoll |

Spätere Etappen ergänzen `konten`, `import_profile`, `regeln`, `vertraege`, `buchung_anteile`, `belege`.

## Home-Assistant-Anbindung

| Entität / Service | Zweck |
|---|---|
| `sensor.finanzen_ausgaben_monat` | Summe des laufenden Monats |
| `sensor.finanzen_ausgaben_jahr` | Summe des laufenden Jahres, Bereichssummen als Attribute |
| `sensor.finanzen_hochrechnung_jahr` | Erwartete Jahressumme |
| `sensor.finanzen_fixkosten_monat` | Wiederkehrende Kosten auf den Monat umgelegt |
| `ha_finance.ausgabe_erfassen` | Ausgabe per Automation, Skript oder Assist |

Optional: Monatssummen je Bereich als Langzeitstatistik an HA übergeben. Dann gehen auch native Statistik-Diagramme über mehrere Jahre.

Datenschutz: Beträge in Sensoren lassen sich abschalten, z. B. für eine Kachel auf geteilten Geräten.

## Etappen

1. **Erfassung und Jahresanalyse:** Bereiche und Kategorien, wiederkehrende Kosten mit Betragshistorie, einzelne Ausgaben, Jahresanalyse mit allen Ansichten oben, Sensoren, Tests, HACS-/hassfest-Prüfung in CI.
2. **CSV-Import:** Kontoumsätze als Ist-Werte, Profile je Bank, Dubletten-Erkennung, Zuordnungsregeln.
3. **Verträge:** Laufzeiten, Kündigungsfristen, Kalender-Entität, Erinnerungen.
4. **Einnahmen und Aufteilung:** Einnahmen in der Analyse, Anteile je Person, Ausgleichssaldo.
5. **Belege:** Upload, Verknüpfung mit Posten und Buchungen.

## Vorlagen und Übernahmen

- **HA Finance Intelligence** (`SpiritSLO-UK/HomeAssistant-expenses-analytics`, Apache-2.0): Code darf mit Lizenzhinweis übernommen werden. Ideen: frei definierbare CSV-Profile, Dubletten-Hash, Priorität der Kategorisierung, Regel aus Korrektur, Beträge exakt statt als Kommazahl.
- **Finance Tracker** (`himanshutak08/financeTracker`, ohne Lizenz): Nur Ideen, kein Code. Panel aus der Integration ausliefern, Websocket-API für das Panel, Abweichung je Monat.

## Umsetzung Etappe 1

Abweichungen vom Entwurf oben, nach Abstimmung:

- **Bereich › Posten** statt Bereich › Kategorie › Posten, wie in einer klassischen Ausgabentabelle. Ein Posten ist eine Zeile.
- **Personen und Konten:** Jeder Posten und jede Ausgabe gehört zu einer Person (z. B. Erwachsene, Kind) oder der Familie und hat ein zahlendes Konto (Gemeinschafts- oder Privatkonto). Einnahmen und Umbuchungen sind Posten mit eigenem Typ; daraus entsteht die Kontenbilanz (Ø pro Monat).
- **Fix und variabel:** Variable Posten sind Schätzwerte. Erfasste Ausgaben, die auf einen variablen Posten zählen, ersetzen die Schätzung in vergangenen Monaten; im laufenden Monat zählt mindestens die Schätzung. Alle anderen Ausgaben kommen als Einzelausgaben dazu.
- **Fälligkeitsmonat offen:** Ist bei nicht-monatlichen Posten der Monat unbekannt, wird der Betrag auch in der Ansicht „nach Fälligkeit“ gleichmäßig verteilt und als Hinweis angezeigt.
- **PIN:** 4 Ziffern, PBKDF2-Hash im Config-Entry, Prüfung auf dem Server, 5 Fehlversuche → 5 Minuten Sperre. Freigegebene Benutzer brauchen im Sidebar-Panel keine PIN; im Kiosk-Modus ist sie immer nötig. Optional Schnellerfassung ohne PIN (ohne Beträge zu sehen).
- **Sensoren** sind optional und standardmäßig aus, weil Sensorwerte für alle HA-Benutzer lesbar sind.

Tabellen: `categories` (Bereiche), `persons`, `accounts`, `items` (Posten), `item_amounts` (Betragshistorie), `item_overrides` (abweichende Monate), `transactions` (Einzelausgaben), `log`.

## Offene Punkte

1. Kiosk-Einbindung: Beispiel-Tab `docs/kiosk/kiosk-finanzen.js` in ein eigenes Panel übernehmen.
2. Etappe 2: CSV-Profile für die verwendeten Banken.

## Stand 0.2.0

- Schema 3: `items.tax`, `transactions.tax` (leer = ungeprüft, 1 = relevant, 0 = nicht relevant), `transactions.counterparty`, `transactions.import_key`, Tabelle `import_keys`.
- Steuer: Reiter „Steuer“ mit Prüfliste je Kalenderjahr und CSV-Export. Eine Buchung erbt das Kennzeichen ihres Postens, solange sie kein eigenes hat.
- Kontoimport: `import_transactions` (Probelauf als Standard). Schlüssel aus Datum, Betrag, Konto, Gegenpartei und Verwendungszweck; gleiche Zeilen einer Datei werden durchgezählt. Bekannte Schlüssel bleiben auch nach dem Löschen bekannt. Ähnliche Buchungen (gleiche Summe, manuell erfasst ±3 Tage) werden zur Entscheidung zurückgehalten.
- Übersicht: Monatsverlauf gestapelt in den Farben der Bereiche, Einnahmen als Marke, Prognose für den nächsten Monat. Filter in einer Zeile unter den Reitern. Die HACS-Prüfung in der CI entfällt.

## Stand 0.3.0 (Etappe 2: Kontoimport)

- Panel: „Ausgaben → Kontoauszug importieren“ und „Einstellungen → Daten“. CSV einlesen (UTF-8 oder Windows-1252, Trennzeichen und Kopfzeile automatisch), Spalten gängiger Banken werden erkannt und lassen sich korrigieren. Das Konto wird über die eigene IBAN (Vorspann oder Spalte „Auftragskonto“) vorgewählt.
- Vorschau zur Freigabe: Status (neu, schon erfasst?, schon importiert), Vorschlag mit Begründung, Zuordnung zu Posten oder Einzelausgabe im Bereich, Steuer-Haken, „Regel“-Haken. Übernommen wird erst, wenn jede Ausgabe zugeordnet oder übersprungen ist.
- Vorschläge (`matching.py`): eigene Umbuchung per IBAN → Regel → letzte Buchung derselben Gegenpartei → Postenname in Gegenpartei/Verwendungszweck. Bei fixen Posten Hinweis, wenn der gebuchte Betrag vom Plan abweicht, mit „Betrag übernehmen“.
- Schema 4: `accounts.iban`, Tabelle `import_rules`. Einnahmen-Buchungen können jetzt auf Einnahmen-Posten zählen (Istwert ersetzt Plan wie bei fixen Ausgaben).

## Stand 0.4.0

- Bereiche können „nicht auswerten“ (z. B. Anlagen): Posten und Buchungen darin zählen weder in Auswertung noch Prognose; die Übersicht nennt nur die Summen.
- Import-Protokoll je Konto (`import_runs`): letzter Import steht bei den Konten in den Einstellungen und über der Buchungsliste; nach fünf Wochen erscheint ein Hinweis unter „Zu erledigen“.
- Übersicht: laufender Monat mit Fortschrittsbalken, Karte „Zu erledigen“, Ringdiagramm der Bereiche, Umschalter Diagramm/Tabelle. Vier Reiter (Übersicht, Ausgaben, Posten, Einstellungen); Steuer liegt in den Einstellungen.
- Ausgaben: Suche über alle Monate, Zuordnung einer Buchung direkt in der Liste ändern.
- Zählweisen heißen „gleichmäßig verteilt“ und „wann abgebucht“.

## Stand 0.4.29 (Kontoauszüge aus Paperless-ngx)

- `paperless.py`: nutzt Adresse und Zugang der HA-Integration `paperless_ngx` (nichts eigenes gespeichert, der Zugang erreicht nie den Browser). Befehle `paperless_info`, `paperless_documents`, `paperless_file`, `paperless_done`, alle nur entsperrt; Dateien nur für Dokumente mit dem Schlagwort „Finanzen: Import“, höchstens 15 MB, keine Weiterleitungen.
- Panel: Quelle „Paperless“ im Import. Das PDF wird wie eine gewählte Datei im Browser gelesen (`readPdfs`), danach gilt der bekannte Ablauf mit Prüfung, Dubletten und Freigabe. Immer ein Auszug je Import.
- `import_transactions` nimmt `document_id`/`document_title`; Tabelle `document_links` (Schema 11) verknüpft neue, verknüpfte und schon vorhandene Buchungen mit dem Dokument. Übersprungene Zeilen und Umbuchungen haben keine Buchung und damit keine Verknüpfung. In Export/Import enthalten, Link im Buchungsfenster.
- Nach dem Import ersetzt „In Finanzen“ das Import-Schlagwort. Es bleibt stehen, wenn Zeilen ohne Datum oder Betrag übrig waren.

## Stand 0.4.28 (Buchungen aufteilen, Kreditkarten beim Konto)

- Schema 10: `transaction_splits` (Teile einer Buchung: Betrag, Bereich oder Posten, Person, Notiz) und `accounts.parent_id` (Kreditkarte → Konto, von dem sie abgebucht wird), neue Kontoart `credit`. Beides in Export/Import. Die Migration ordnet Konten mit Kartennamen dem einen Privatkonto ihres Inhabers zu; ist das nicht eindeutig, bleibt das Konto, wie es ist.
- Aufteilen: 2 bis 30 Teile, Summe = Betrag, nur Ausgaben (auch Gutschriften). Die Buchung bleibt eine Zeile (Kontostand, Dubletten-Prüfung, Steuer), `analysis.expand_splits` zählt die Teile einzeln. Sammelzuordnung, Regeln und Amazon ändern eine aufgeteilte Buchung nicht; `save_transaction` ohne `splits` lehnt Änderungen an Betrag oder Zuordnung ab.
- Befehle: `transaction` (eine Buchung roh, mit `splits`), `transactions` mit `parts: true` (Teile als eigene Zeilen mit gleicher `id`, `part`, `full_amount`, dazu `merchant`).
- Kreditkarten: `merge_cards` rechnet Kartenumsätze beim Konto mit. Die Abrechnung (Bereich „Ausgleich eigener Konten“) fällt weg, soweit Kartenumsätze sie erklären; der Rest steht als „Karte ohne Umsätze“ im Geldfluss. `analyse()` liefert `account_parts` und in `accounts` die Karten mit `parent_id`.
- Oberfläche: `txdialog.js` (Buchungsfenster, `store.openTx(id)`, auch im Kiosk), Geldfluss mit Aufschlüsselung nach Posten, Empfänger oder Konto, Karten eingerückt unter ihrem Konto (Übersicht, Kontofilter, Einstellungen).
- Behoben: Im Geldfluss konnten ein Einnahmen-Posten und ein Bereich mit gleicher ID verwechselt werden.

## Stand 0.4.27 (Kontostand zum Stichtag)

- Schema 9: `account_balances` (Konto, Stichtag, Stand in Cent; Stand am Ende des Tages, gleicher Tag ersetzt), in Export/Import.
- `balances.py`: Bewegungen eines Kontos im Zeitraum (start, end]: Buchungen des Kontos (ohne Konto: Konto des Postens; alle Bereiche, auch „nicht auswerten“), Umbuchungs-Posten mit Ist-Wert (item_overrides, Datum der Importzeile, sonst Monatsanfang), ohne Ist mit Plan, sobald der Monat begonnen hat (`plan: true`, als „nur geplant“ ausgewiesen). Je Paar von Ständen: errechnet, Abweichung, Monatsübersicht; dazu der errechnete Stand heute.
- Befehle `balances`, `save_balance`, `delete_balance`, `balance_moves`. Karte „Kontostand abgleichen“ unter dem Geldfluss (folgt dem Kontofilter).
- Geldfluss: Antippen eines Stroms oder Elements klappt die Buchungen darunter gleich auf.

## Stand 0.4.26 (PDF, Händler, Lernen, Abos, Amazon)

- PDF: `readPdfs` in `frontend/ocr.js` (pdf.js 6 im Ordner `ocr/`) nimmt die Textebene mit Position; Seiten ohne Text werden gezeichnet und per Texterkennung gelesen. `parseRows(…, dense)` wertet Tabellen ohne Abstände aus (Zeilen ohne Betrag gehören zur Buchung darüber), erkennt Soll/Haben-Spalten und nachgestelltes S/H/−; `checkBalance` vergleicht Anfangs- und Endstand mit der Summe, dreht ein einzelnes fehlendes Vorzeichen um oder markiert alles als unsicher. PDF-Zeilen sind `origin: "ocr"` (lockerer Abgleich ±3 Tage).
- `merchant.py`: Händler aus Gegenpartei und Zweck (Zahlungsdienst, Karten- und Buchungsart, Filialnummer, bekannte Händler), Gläubiger-ID und Mandatsreferenz. Regeln gelten für den Händler; die Gegenpartei nur ohne Zahlungsdienst. Neue Regeln aus dem Import heißen wie der Händler (`rule_pattern`).
- `matching.py`: gelernte Zuordnungen je Schlüssel (Vertrag, Gläubiger, Händler, Gegenpartei), häufigste gewinnt; `confidence` 0..1 und `confidence_label`. Ähnlicher Händler (gemeinsames Wort, einheitliche Zuordnung) als schwacher Vorschlag.
- `recurring.py` + Befehle `recurring`, `recurring_adopt`, `dismiss`: Rhythmus 1/2/3/6/12 Monate, mindestens 3 (halb-/jährlich 2) Buchungen, noch aktiv; Buchungen fester Posten zählen nicht.
- `amazon.py` + Befehle `amazon_match`, `amazon_apply`: Lieferungen (im Browser aus `Retail.OrderHistory*.csv` bzw. CSV mit Bestellnummer/Datum/Betrag gelesen, ZIP per DecompressionStream) gegen Ausgaben: Bestellnummer + Betrag, sonst Amazon-Buchung mit gleichem Betrag zwischen Bestellung und 12 Tagen nach Versand, sonst ganze Bestellung. Schreibt nur Notiz und Zuordnung.
- Schema 8: Tabellen `dismissed` und `amazon_links` (je Lieferung und Buchung nur einmal), beide in Export/Import.

## Stand 0.4.25 (Import aus Bildschirmfotos)

- Import im Kiosk (Home-Panel) freigeschaltet: Kontoauszug importieren, Zuordnung ändern, Regeln. Der JSON-Import (ersetzt alles) bleibt der Seitenleiste vorbehalten.
- Bildschirmfotos: `frontend/ocr.js` (Tesseract 7, LSTM, SIMD, Sprachdaten `deu` best_int) liest Wörter mit Position, `frontend/ocr-parse.js` bildet daraus Zeilen, Einträge (Abstand) und Buchungen: Betrag (Vorzeichen oder Farbe grün/rot), Datum (Überschrift oder je Buchung, auch „Heute“/„Gestern“, Jahr ergänzt), Name und Untertitel. Kontostand/Saldo-Zeilen werden ignoriert. Mehrere Fotos: je Buchung zählt die höchste Anzahl in einem einzelnen Foto (Überlappung).
- Doppelt-Schutz: Foto-Zeilen tragen `origin: "ocr"`, ihr Schlüssel beginnt mit `ocr:`. Zwischen Foto- und anderen importierten Buchungen gilt „ähnlich“ bei gleicher Summe, gleichem Konto und ±3 Tagen (sonst gleicher Tag).
- Schema 7: Tabelle `import_transfers` (Schlüssel, Posten, Monat, Betrag, Konto). Aktion `transfer` im Import setzt den Monatswert des Umbuchungs-Postens auf die Summe der Zeilen (abgebendes Konto zuerst, sonst empfangendes). Vorschlag bei eigener IBAN mit passendem Posten oder per Regel auf einen Umbuchungs-Posten.
- Dateien der Texterkennung unter `custom_components/ha_finance/ocr/`, ausgeliefert unter `/ha_finance_static/ocr/` mit Cache.

