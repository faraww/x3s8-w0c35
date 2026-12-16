"""Händlerkennung für Kontobuchungen (reine Funktionen, ohne Home Assistant).

Banken schreiben den eigentlichen Händler oft hinter Zahlungsdienst, Kartenart oder Buchungsart
("PAYPAL *SPOTIFY", "Kartenzahlung VISA REWE MARKT 4711", "SumUp *Bäckerei Schmidt") oder nur in den
Verwendungszweck ("PayPal Europe …", "Ihr Einkauf bei SPOTIFY"). Lastschriften tragen außerdem eine
Gläubiger-ID und eine Mandatsreferenz: beide zusammen kennzeichnen einen Vertrag eindeutig.
"""

from __future__ import annotations

import re
from typing import Any

# Zahlungsdienste: Händler steht hinter dem Stern bzw. im Verwendungszweck
_PROCESSORS = (
    r"paypal(?:\s*\(europe\))?", r"pp", r"sumup", r"sum\s*up", r"zettle(?:_)?", r"izettle", r"iz", r"sq", r"square",
    r"stripe", r"klarna", r"google", r"apple\s*pay", r"mollie", r"adyen", r"payone", r"crv", r"vr\s*pay", r"lsp",
)
_PROCESSOR_STAR = re.compile(rf"^(?:{'|'.join(_PROCESSORS)})\s*\*\s*(.+)$", re.IGNORECASE)
_PROCESSOR_NAME = re.compile(r"^(paypal|klarna|sofort|ratepay|mollie|stripe|adyen|unzer|computop|payone)\b", re.IGNORECASE)
# „Ihr Einkauf bei X“, „Bestellung bei X“, „Zahlung an X“
_VIA_NOTE = re.compile(
    r"(?:ihr\s+einkauf\s+bei|einkauf\s+bei|bestellung\s+bei|ihre\s+zahlung\s+an|zahlung\s+an)\s+"
    r"([^,;·/]+?)(?=\s*(?:,|;|·|/|$|\bihr\b|\bvom\b|\bam\b|\bnr\b|\bbestell))",
    re.IGNORECASE,
)
# Buchungsart und Kartenart vor dem Namen (wie sie in PDF-Auszügen und manchen CSV-Exporten stehen)
_LEADING = re.compile(
    r"^(?:(?:sepa[-\s]*)?(?:basis|firmen)?[-\s]*(?:erst|folge)?lastschrift(?:\s*\(?einzug\)?)?|kartenzahlung|kartenumsatz|"
    r"karte|debitk(?:arte)?|girocard|ec[-\s]?karte|ec|maestro|v\s*pay|visa(?:\s*debit)?|mastercard|mc|"
    r"apple\s*pay|google\s*pay|kontaktlos|überweisung|ueberweisung|echtzeit[-\s]*überweisung|gutschrift|"
    r"dauerauftrag|abbuchung|zahlung|einzug|bargeldauszahlung|lohn/gehalt|gehalt)\b[\s:.\-/]*",
    re.IGNORECASE,
)
# Bekannte Händler mit vielen Schreibweisen
_KNOWN = [
    (re.compile(r"\b(?:amzn|amazon)(?:\s*(?:mktp|marketplace|payments|eu|europe|digital|prime|retail|\.de|\.com)\b)?", re.I), "Amazon"),
    (re.compile(r"\bapple\.com/bill|\bapple\s+services\b|\bitunes\b", re.I), "Apple"),
    (re.compile(r"\bnetflix", re.I), "Netflix"),
    (re.compile(r"\bspotify", re.I), "Spotify"),
    (re.compile(r"\byoutube", re.I), "YouTube"),
    (re.compile(r"\bdisney\s*plus|\bdisney\+", re.I), "Disney+"),
    (re.compile(r"\baudible", re.I), "Audible"),
    (re.compile(r"\bdb\s+vertrieb|\bdeutsche\s+bahn\b|\bbahn\.de", re.I), "Deutsche Bahn"),
    (re.compile(r"\bdm[-\s]drogerie|\bdm\s+fil", re.I), "dm-drogerie markt"),
]
_VIA_NAMES = {
    "paypal": "PayPal", "paypaleurope": "PayPal", "pp": "PayPal", "sumup": "SumUp", "zettle": "Zettle", "izettle": "Zettle",
    "iz": "Zettle", "sq": "Square", "square": "Square", "stripe": "Stripe", "klarna": "Klarna", "google": "Google",
    "applepay": "Apple Pay", "mollie": "Mollie", "adyen": "Adyen", "payone": "Payone", "sofort": "Sofort", "ratepay": "Ratepay",
    "unzer": "Unzer", "computop": "Computop", "crv": "CRV", "vrpay": "VR pay", "lsp": "LSP",
}
_STORE_NUMBER = re.compile(r"(?:\s+(?:fil(?:iale)?\.?|nr\.?|markt\s*nr\.?)?\s*\d[\d\s./-]*)+$", re.IGNORECASE)
_AFTER_SEPARATOR = re.compile(r"\s*(?://|\s/\s|\s-\s{1,}\d|,\s*\d).*$")
_CREDITOR = re.compile(r"\b([A-Z]{2}\d{2}\s?ZZZ\s?[0-9A-Z]{6,28})\b")
_MANDATE = re.compile(r"(?:mandatsref(?:erenz)?|mandat|mref)\s*[.:+]?\s*([A-Za-z0-9][A-Za-z0-9\-_./]{2,34})", re.IGNORECASE)


def creditor_id(text: Any) -> str | None:
    """Gläubiger-Identifikationsnummer (z. B. DE98ZZZ09999999999) aus Gegenpartei oder Verwendungszweck."""
    m = _CREDITOR.search(str(text or "").upper())
    return re.sub(r"\s+", "", m.group(1)) if m else None


def mandate_ref(text: Any) -> str | None:
    m = _MANDATE.search(str(text or ""))
    return m.group(1).rstrip(".").upper() if m else None


def _tidy(name: str) -> str:
    name = _AFTER_SEPARATOR.sub("", name)
    name = re.sub(r"\s+", " ", name).strip(" .,;:-*/")
    stripped = _STORE_NUMBER.sub("", name).strip(" .,;:-*/")
    return stripped if len(stripped) >= 2 else name


def merchant(counterparty: Any, note: Any = "") -> dict:
    """{name, via, creditor_id, mandate}: name ist der eigentliche Händler, via der Zahlungsdienst (falls einer)."""
    cp = re.sub(r"\s+", " ", str(counterparty or "")).strip()
    text = re.sub(r"\s+", " ", str(note or "")).strip()
    via = None
    name = cp
    # Buchungsart vorn abschneiden (mehrfach: "Kartenzahlung VISA …")
    for _ in range(3):
        cut = _LEADING.sub("", name, count=1)
        if cut == name or len(cut) < 2:
            break
        name = cut
    m = _PROCESSOR_STAR.match(name)
    if m:
        via = re.split(r"\s*\*", name, maxsplit=1)[0].strip()
        name = m.group(1)
    elif _PROCESSOR_NAME.match(name):
        n = _VIA_NOTE.search(text) or _VIA_NOTE.search(name)
        if n:
            via = _PROCESSOR_NAME.match(name).group(1)
            name = n.group(1)
    for pattern, known in _KNOWN:
        if pattern.search(name):
            name = known
            break
    else:
        name = _tidy(name)
    if via:
        via = _VIA_NAMES.get(re.sub(r"[^a-z]", "", via.lower()), via.strip())
    both = f"{cp} {text}"
    return {
        "name": name or cp,
        "via": via,
        "creditor_id": creditor_id(both),
        "mandate": mandate_ref(both),
    }


__all__ = ["merchant", "creditor_id", "mandate_ref"]
