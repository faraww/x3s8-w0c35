"""PIN-Prüfung, Fehlversuch-Sperre und Entsperr-Sitzungen.

Die PIN schützt vor neugierigen Blicken auf geteilten Geräten (z. B. Wandtablets).
Sie wird nur als PBKDF2-Hash gespeichert und immer serverseitig geprüft.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import threading
import time
from dataclasses import dataclass, field
from typing import Callable

PIN_RE = re.compile(r"^\d{4}$")
ITERATIONS = 200_000
MAX_FAILURES = 5
LOCKOUT_SECONDS = 300


def valid_pin_format(pin: str) -> bool:
    """Return True for exactly four digits."""
    return isinstance(pin, str) and bool(PIN_RE.match(pin))


def hash_pin(pin: str, salt: str | None = None) -> tuple[str, str]:
    """Return (hash_hex, salt_hex)."""
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), ITERATIONS)
    return digest.hex(), salt


def verify_pin(pin: str, pin_hash: str, salt: str) -> bool:
    if not valid_pin_format(pin) or not pin_hash or not salt:
        return False
    candidate, _ = hash_pin(pin, salt)
    return hmac.compare_digest(candidate, pin_hash)


class PinLockedError(Exception):
    """Too many failed attempts."""

    def __init__(self, seconds: int) -> None:
        super().__init__(f"Zu viele Fehlversuche, gesperrt für {seconds} s")
        self.seconds = seconds


@dataclass
class _Session:
    user_id: str
    expires: float
    duration: float


@dataclass
class PinGuard:
    """Holds the PIN hash, failure counters and unlock sessions (in memory)."""

    pin_hash: str
    salt: str
    clock: Callable[[], float] = time.monotonic
    _sessions: dict[str, _Session] = field(default_factory=dict)
    _failures: dict[str, list[float]] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def set_pin(self, pin_hash: str, salt: str) -> None:
        with self._lock:
            self.pin_hash = pin_hash
            self.salt = salt
            self._sessions.clear()

    def unlock(self, user_id: str, pin: str, minutes: float) -> str:
        """Check the PIN; on success return a session token."""
        now = self.clock()
        with self._lock:
            fails = [t for t in self._failures.get(user_id, []) if now - t < LOCKOUT_SECONDS]
            self._failures[user_id] = fails
            if len(fails) >= MAX_FAILURES:
                raise PinLockedError(int(LOCKOUT_SECONDS - (now - fails[0])) + 1)
        ok = verify_pin(pin, self.pin_hash, self.salt)
        with self._lock:
            if not ok:
                self._failures.setdefault(user_id, []).append(now)
                remaining = MAX_FAILURES - len(self._failures[user_id])
                if remaining <= 0:
                    raise PinLockedError(LOCKOUT_SECONDS)
                raise ValueError(f"PIN falsch, noch {remaining} Versuche")
            self._failures.pop(user_id, None)
            token = secrets.token_urlsafe(24)
            duration = max(1.0, minutes) * 60
            self._sessions[token] = _Session(user_id, now + duration, duration)
            self._purge(now)
            return token

    def check(self, user_id: str, token: str | None) -> bool:
        """Return True if *token* is a valid session of *user_id*; extends it (sliding)."""
        if not token:
            return False
        now = self.clock()
        with self._lock:
            session = self._sessions.get(token)
            if session is None or session.user_id != user_id or session.expires < now:
                if session is not None and session.expires < now:
                    self._sessions.pop(token, None)
                return False
            session.expires = now + session.duration
            return True

    def lock(self, token: str | None) -> None:
        with self._lock:
            if token:
                self._sessions.pop(token, None)

    def _purge(self, now: float) -> None:
        for tok in [t for t, s in self._sessions.items() if s.expires < now]:
            self._sessions.pop(tok, None)
