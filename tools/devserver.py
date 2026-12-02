"""Entwicklungsserver: Panel im Browser ohne Home Assistant testen.

Startet das echte Backend (FinanceCore + SQLite) und liefert das Frontend sowie
tools/harness.html aus. Die Harness simuliert hass.callWS per HTTP.

Aufruf:
  python3 tools/devserver.py [--port 8765] [--db /tmp/haf.db] [--import daten.json]
                             [--pin 1234] [--mdi pfad/zu/@mdi/js]
Dann: http://localhost:8765/tools/harness.html  (Parameter: ?kiosk=1, ?user=guest, ?dark=1)
"""

from __future__ import annotations

import argparse
import importlib
import json
import sys
import types
from datetime import date
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PKG_DIR = ROOT / "custom_components" / "ha_finance"


def load_package():
    """Import the integration modules without running __init__.py (needs no HA)."""
    pkg = types.ModuleType("haf")
    pkg.__path__ = [str(PKG_DIR)]
    sys.modules["haf"] = pkg
    return (
        importlib.import_module("haf.core"),
        importlib.import_module("haf.storage"),
        importlib.import_module("haf.pin"),
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--db", default=":memory:")
    parser.add_argument("--import", dest="import_file")
    parser.add_argument("--pin", default="1234")
    parser.add_argument("--mdi", help="Ordner von @mdi/js (für echte Symbole in der Harness)")
    parser.add_argument("--today", help="Datum JJJJ-MM-TT für Tests")
    parser.add_argument("--quick", action="store_true", help="Schnellerfassung ohne PIN erlauben")
    args = parser.parse_args()

    core_mod, storage_mod, pin_mod = load_package()
    storage = storage_mod.Storage(args.db)
    storage.open()
    if args.import_file:
        storage.import_data(json.loads(Path(args.import_file).read_text("utf-8")))
    pin_hash, salt = pin_mod.hash_pin(args.pin)
    today = date.fromisoformat(args.today) if args.today else None
    core = core_mod.FinanceCore(
        storage,
        pin_mod.PinGuard(pin_hash, salt),
        core_mod.Settings(trusted_users=["trusted"], quick_entry_without_pin=args.quick),
        version="dev",
        today=(lambda: today) if today else date.today,
    )
    mdi_dir = Path(args.mdi).resolve() if args.mdi else None

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(ROOT), **kw)

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def translate_path(self, path):
            if mdi_dir and path.startswith("/mdi/"):
                return str(mdi_dir / path[len("/mdi/"):].split("?")[0])
            return super().translate_path(path)

        def log_message(self, fmt, *args):  # leiser
            pass

        def do_POST(self):
            if self.path != "/ws":
                self.send_error(404)
                return
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])) or b"{}")
            msg = body["msg"]
            caller = core_mod.Caller(
                user_id=body.get("user", "trusted"),
                name=body.get("user", "trusted"),
                token=msg.get("token"),
                kiosk=bool(msg.get("kiosk")),
            )
            name = msg["type"].split("/", 1)[1]
            try:
                if name == "users":  # in HA liefert websocket.py die echten Benutzer
                    if core.access_level(caller) != core_mod.ACCESS_FULL:
                        raise core_mod.AccessDenied("Finanzen sind gesperrt")
                    result = {"ok": True, "result": [
                        {"id": "trusted", "name": "Testbenutzer"}, {"id": "guest", "name": "Gast"},
                    ]}
                else:
                    result = {"ok": True, "result": core.dispatch(name, msg.get("data") or {}, caller)}
            except core_mod.AccessDenied as err:
                result = {"ok": False, "code": "locked", "message": str(err)}
            except storage_mod.ValidationError as err:
                result = {"ok": False, "code": "invalid", "message": str(err)}
            data = json.dumps(result, ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"http://127.0.0.1:{args.port}/tools/harness.html  (PIN {args.pin})")
    server.serve_forever()


if __name__ == "__main__":
    main()
