"""Kontoauszüge aus Paperless-ngx holen (Zugang der HA-Integration paperless_ngx, nichts eigenes gespeichert).

In Paperless markiert das Schlagwort „Finanzen: Import“ die Auszüge, die hier angeboten werden; nach dem Import
wird daraus „In Finanzen“. Dateien gibt es nur für so markierte Dokumente, nie für andere.
"""

from __future__ import annotations

import base64
from typing import Any

import aiohttp
from homeassistant.const import CONF_API_KEY, CONF_URL, CONF_VERIFY_SSL
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .storage import ValidationError

PAPERLESS_DOMAIN = "paperless_ngx"
TAG_IMPORT = "Finanzen: Import"
TAG_DONE = "In Finanzen"
MAX_BYTES = 15 * 1024 * 1024
TIMEOUT = aiohttp.ClientTimeout(total=60)


def _entry(hass: HomeAssistant):
    for entry in hass.config_entries.async_entries(PAPERLESS_DOMAIN, include_disabled=False, include_ignore=False):
        if entry.data.get(CONF_URL) and entry.data.get(CONF_API_KEY):
            return entry
    return None


def base_url(entry) -> str:
    url = str(entry.data[CONF_URL]).strip().rstrip("/")
    return url if "://" in url else f"https://{url}"


def _document_id(data: dict) -> int:
    value = data.get("id")
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ValidationError("Paperless: Dokument fehlt")
    return value


class _Client:
    def __init__(self, hass: HomeAssistant) -> None:
        entry = _entry(hass)
        if entry is None:
            raise ValidationError("Paperless-ngx ist in Home Assistant nicht eingerichtet")
        self._base = base_url(entry)
        self._headers = {"Authorization": f"Token {entry.data[CONF_API_KEY]}"}
        self._session = async_get_clientsession(hass, entry.data.get(CONF_VERIFY_SSL, True))

    async def request(self, method: str, path: str, *, raw: bool = False, **kwargs: Any) -> Any:
        try:
            # keine Weiterleitungen: der Zugang soll nur an die eingetragene Adresse gehen
            async with self._session.request(
                method, f"{self._base}/api/{path}", headers=self._headers, timeout=TIMEOUT,
                allow_redirects=False, **kwargs,
            ) as res:
                if res.status in (401, 403):
                    raise ValidationError("Paperless: Zugang abgelehnt, bitte die Paperless-Integration prüfen")
                if res.status == 404:
                    raise ValidationError("Paperless: Dokument nicht gefunden")
                if not 200 <= res.status < 300:
                    raise ValidationError(f"Paperless: Fehler {res.status}")
                if not raw:
                    return await res.json()
                data = bytearray()
                async for chunk in res.content.iter_chunked(65536):
                    data += chunk
                    if len(data) > MAX_BYTES:
                        raise ValidationError("Paperless: Datei ist zu groß (über 15 MB)")
                return bytes(data)
        except ValidationError:  # eigene Meldung (ist auch ein ValueError)
            raise
        except (aiohttp.ClientError, TimeoutError, ValueError) as err:
            raise ValidationError("Paperless ist nicht erreichbar") from err

    async def tag_id(self, name: str) -> int:
        page = await self.request("GET", "tags/", params={"name__iexact": name})
        for tag in page.get("results", []):
            if str(tag.get("name", "")).casefold() == name.casefold():
                return tag["id"]
        raise ValidationError(f"In Paperless fehlt das Schlagwort „{name}“")

    async def marked(self, doc_id: int) -> tuple[dict, int]:
        """Dokument, sofern es zum Import markiert ist, und die ID des Import-Schlagworts."""
        tag = await self.tag_id(TAG_IMPORT)
        doc = await self.request("GET", f"documents/{doc_id}/")
        if tag not in doc.get("tags", []):
            raise ValidationError(f"Das Dokument hat in Paperless nicht das Schlagwort „{TAG_IMPORT}“")
        return doc, tag


async def info(hass: HomeAssistant, data: dict) -> dict:
    entry = _entry(hass)
    return {"available": entry is not None, "url": base_url(entry) if entry else None, "tag": TAG_IMPORT}


async def documents(hass: HomeAssistant, data: dict) -> list[dict]:
    """Zum Import markierte Dokumente, neueste zuerst."""
    client = _Client(hass)
    tag = await client.tag_id(TAG_IMPORT)
    await client.tag_id(TAG_DONE)  # fehlt es, lieber vor dem Import melden
    page = await client.request(
        "GET", "documents/",
        params={"tags__id__all": tag, "ordering": "-created", "page_size": 100, "fields": "id,title,created"},
    )
    return [
        {"id": d["id"], "title": d.get("title") or f"Dokument {d['id']}", "created": str(d.get("created") or "")[:10]}
        for d in page.get("results", [])
    ]


async def file(hass: HomeAssistant, data: dict) -> dict:
    """PDF eines markierten Dokuments (Base64); gelesen wird es im Browser wie eine gewählte Datei."""
    doc_id = _document_id(data)
    client = _Client(hass)
    doc, _tag = await client.marked(doc_id)
    content = await client.request("GET", f"documents/{doc_id}/download/", raw=True)
    if b"%PDF-" not in content[:1024]:
        raise ValidationError("Paperless: Das Dokument ist kein PDF")
    return {
        "id": doc_id, "title": doc.get("title") or f"Dokument {doc_id}",
        "content": base64.b64encode(content).decode("ascii"),
    }


async def done(hass: HomeAssistant, data: dict) -> dict:
    """Nach dem Import: „Finanzen: Import“ durch „In Finanzen“ ersetzen, andere Schlagwörter bleiben."""
    doc_id = _document_id(data)
    client = _Client(hass)
    doc, tag = await client.marked(doc_id)
    done_tag = await client.tag_id(TAG_DONE)
    tags = [t for t in doc["tags"] if t not in (tag, done_tag)] + [done_tag]
    await client.request("PATCH", f"documents/{doc_id}/", json={"tags": tags})
    return {}


COMMANDS = {
    "paperless_info": info,
    "paperless_documents": documents,
    "paperless_file": file,
    "paperless_done": done,
}
