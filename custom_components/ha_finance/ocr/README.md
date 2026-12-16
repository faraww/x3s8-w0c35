# Texterkennung und PDF (Bildschirmfotos und PDF-Kontoauszüge im Kontoimport)

Läuft vollständig im Browser, nichts verlässt Home Assistant.

| Datei | Herkunft |
|---|---|
| tesseract.esm.min.js, worker.min.js | npm `tesseract.js@7.0.0` (dist) |
| tesseract-core-simd-lstm.wasm.js | npm `tesseract.js-core@7.0.0` |
| deu.traineddata.gz | npm `@tesseract.js-data/deu@1.0.0` (4.0.0_best_int) |
| pdf.min.mjs, pdf.worker.min.mjs | npm `pdfjs-dist@6.5.438` (legacy/build, läuft auch auf älteren iPads) |

Lizenz: Apache-2.0 (LICENSE-*). Ausgeliefert unter `/ha_finance_static/ocr/` (frontend.py), getrennt vom
versionierten Panel, damit die Dateien im Browser-Cache bleiben.
