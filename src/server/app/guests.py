"""In-memory guests and robot sessions.

Nothing is written to disk and no photos are kept. A guest is a card (user id + room)
and, after their first visit to the robot, a 128-number face template. Everything is
gone when the server stops; checkout deletes the guest and voids the card.
"""

import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from threading import Lock

import numpy as np

from . import config
from .cards import Card


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@dataclass
class Guest:
    card: Card
    feature: np.ndarray | None = None
    enrolled_at: str | None = None

    @property
    def enrolled(self) -> bool:
        return self.feature is not None


class GuestStore:
    """Guests by user id. Only cards in this store are accepted, so checkout voids a card."""

    def __init__(self):
        self._guests: dict[str, Guest] = {}
        self._lock = Lock()

    def add(self, card: Card) -> Guest:
        with self._lock:
            guest = self._guests[card.user_id] = Guest(card)
        return guest

    def get(self, user_id: str) -> Guest | None:
        with self._lock:
            return self._guests.get(user_id)

    def all(self) -> list[Guest]:
        with self._lock:
            return sorted(self._guests.values(), key=lambda g: (g.card.room, g.card.issued_at))

    def enroll(self, user_id: str, feature: np.ndarray) -> Guest | None:
        with self._lock:
            guest = self._guests.get(user_id)
            if guest:
                guest.feature, guest.enrolled_at = feature, _now()
            return guest

    def remove(self, user_id: str) -> bool:
        with self._lock:
            return self._guests.pop(user_id, None) is not None


@dataclass
class EnrollSession:
    """Issued after a valid scan of a card that has no face yet. Used once."""

    user_id: str
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    created: float = field(default_factory=time.monotonic)
    used: bool = False


@dataclass
class VerifySession:
    """Issued after a valid scan of an enrolled card. The window starts with the first frame,
    so the guest has time to lower the card. Accepted when at least `min_frames` arrived within
    `seconds` and `min_ratio` of them matched. Frames without a face count as misses."""

    user_id: str
    room: str
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    created: float = field(default_factory=time.monotonic)
    started: float | None = None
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
            if self.started is None:
                self.started = time.monotonic()
            if not self.finished:
                self.results.append(match)
            return self._status()

    def status(self) -> dict:
        with self._lock:
            return self._status()

    def _status(self) -> dict:
        if self.final:
            return self.final
        elapsed = 0.0 if self.started is None else time.monotonic() - self.started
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


Session = EnrollSession | VerifySession


class SessionStore:
    TTL = 120  # seconds a session is kept after it was created

    def __init__(self):
        self._sessions: dict[str, Session] = {}
        self._lock = Lock()

    def add(self, session: Session) -> Session:
        with self._lock:
            now = time.monotonic()
            self._sessions = {k: s for k, s in self._sessions.items() if now - s.created < self.TTL}
            self._sessions[session.id] = session
        return session

    def get(self, session_id: str) -> Session | None:
        with self._lock:
            return self._sessions.get(session_id)
