"""In-memory guest templates and live verification sessions.

Nothing is written to disk and no photos are kept: a guest is a room number plus a
128-number face template. Everything is gone when the server stops, and checkout
deletes the template right away.
"""

import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from threading import Lock

import numpy as np

from . import config


@dataclass
class Guest:
    room: str
    feature: np.ndarray
    checked_in_at: str


class GuestStore:
    def __init__(self):
        self._guests: dict[str, Guest] = {}
        self._lock = Lock()

    def check_in(self, room: str, feature: np.ndarray) -> Guest:
        guest = Guest(room, feature, datetime.now(timezone.utc).isoformat(timespec="seconds"))
        with self._lock:
            self._guests[room] = guest  # checking in again replaces the template
        return guest

    def get(self, room: str) -> Guest | None:
        with self._lock:
            return self._guests.get(room)

    def all(self) -> list[Guest]:
        with self._lock:
            return sorted(self._guests.values(), key=lambda g: g.room)

    def check_out(self, room: str) -> bool:
        with self._lock:
            return self._guests.pop(room, None) is not None


@dataclass
class VerifySession:
    """Frames sent within `seconds` are compared with the room's template.
    Accepted when at least `min_frames` arrived and `min_ratio` of them matched.
    Frames without a face count as misses."""

    room: str
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    started: float = field(default_factory=time.monotonic)
    seconds: float = config.VERIFY_SECONDS
    min_ratio: float = config.VERIFY_MIN_RATIO
    min_frames: int = config.VERIFY_MIN_FRAMES
    results: list[bool] = field(default_factory=list)
    final: dict | None = None
    _lock: Lock = field(default_factory=Lock, repr=False)

    @property
    def finished(self) -> bool:
        return self.final is not None

    def record(self, match: bool) -> dict:
        with self._lock:
            if not self.finished:
                self.results.append(match)
            return self._status()

    def status(self) -> dict:
        with self._lock:
            return self._status()

    def _status(self) -> dict:
        if self.final:
            return self.final
        elapsed = time.monotonic() - self.started
        frames = len(self.results)
        matches = sum(self.results)
        status = {
            "state": "running",
            "elapsed": round(min(elapsed, self.seconds), 2),
            "seconds": self.seconds,
            "frames": frames,
            "matches": matches,
            "ratio": round(matches / frames, 3) if frames else 0.0,
            "min_ratio": self.min_ratio,
            "min_frames": self.min_frames,
        }
        if elapsed < self.seconds:
            return status
        if frames < self.min_frames:
            status |= {"state": "rejected", "reason": f"Only {frames} frames arrived in {self.seconds:g} s; at least {self.min_frames} are needed."}
        elif status["ratio"] < self.min_ratio:
            status |= {"state": "rejected", "reason": f"At least {self.min_ratio:.0%} of frames must match."}
        else:
            status["state"] = "accepted"
        self.final = status
        return status


class SessionStore:
    TTL = 120  # seconds a finished or abandoned session is kept

    def __init__(self):
        self._sessions: dict[str, VerifySession] = {}
        self._lock = Lock()

    def start(self, room: str) -> VerifySession:
        session = VerifySession(room)
        with self._lock:
            now = time.monotonic()
            self._sessions = {k: s for k, s in self._sessions.items() if now - s.started < self.TTL}
            self._sessions[session.id] = session
        return session

    def get(self, session_id: str) -> VerifySession | None:
        with self._lock:
            return self._sessions.get(session_id)
