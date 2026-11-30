"""Gemeinsame Fixtures."""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    """Custom-Integrationen in allen Tests erlauben."""
    return


@pytest.fixture(autouse=True)
def isolated_config_dir(request, tmp_path):
    """Jede HA-Testinstanz bekommt ein eigenes Konfigurationsverzeichnis (eigene Datenbank)."""
    if "hass" in request.fixturenames:
        hass = request.getfixturevalue("hass")
        hass.config.config_dir = str(tmp_path)
    return
