"""Auslieferung des Panels (Sidebar) und der Module für die Kiosk-Einbindung."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant, callback

from .const import (
    DOMAIN,
    PANEL_ELEMENT,
    PANEL_ICON,
    PANEL_TITLE,
    PANEL_URL_PATH,
    STATIC_URL_BASE,
)

FRONTEND_DIR = Path(__file__).parent / "frontend"
# Texterkennung (groß, ändert sich selten): eigener, unversionierter Pfad, damit der Browser sie behält.
# Das Panel lädt sie relativ zu sich selbst als ../ocr/.
OCR_DIR = Path(__file__).parent / "ocr"
_REGISTERED_KEY = f"{DOMAIN}_static_paths"


def _compute_version() -> str:
    """Manifest version plus a short hash of all frontend files.

    Every change of a frontend file gives a new URL, so no browser or
    Companion-App cache can serve a stale panel.
    """
    manifest = json.loads((Path(__file__).parent / "manifest.json").read_text("utf-8"))
    digest = hashlib.sha256()
    for path in sorted(FRONTEND_DIR.rglob("*")):
        if path.is_file():
            digest.update(path.relative_to(FRONTEND_DIR).as_posix().encode())
            digest.update(path.read_bytes())
    return f"{manifest['version']}-{digest.hexdigest()[:8]}"


async def frontend_version(hass: HomeAssistant) -> str:
    return await hass.async_add_executor_job(_compute_version)


async def async_register_frontend(hass: HomeAssistant, version: str) -> None:
    """Serve the frontend under a versioned path and register the sidebar panel."""
    registered: set[str] = hass.data.setdefault(_REGISTERED_KEY, set())
    url = f"{STATIC_URL_BASE}/{version}"
    if url not in registered:
        await hass.http.async_register_static_paths(
            [StaticPathConfig(url, str(FRONTEND_DIR), cache_headers=False)]
        )
        registered.add(url)
    ocr_url = f"{STATIC_URL_BASE}/ocr"
    if ocr_url not in registered and OCR_DIR.is_dir():
        await hass.http.async_register_static_paths(
            [StaticPathConfig(ocr_url, str(OCR_DIR), cache_headers=True)]
        )
        registered.add(ocr_url)

    frontend.async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_URL_PATH,
        webcomponent_name=PANEL_ELEMENT,
        sidebar_title=PANEL_TITLE,
        sidebar_icon=PANEL_ICON,
        module_url=f"{url}/ha-finance-panel.js",
        embed_iframe=False,
        trust_external=False,
        require_admin=False,
        config={"version": version},
    )


@callback
def async_unregister_frontend(hass: HomeAssistant) -> None:
    frontend.async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)
