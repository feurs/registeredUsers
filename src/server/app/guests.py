"""Guests and robot sessions.

No photos are kept. A guest is a card (user id + room), their name and the consent given
at reception, and, after their first visit to the robot, a 128-number face template (only
with face consent). GuestStore keeps them in memory: gone when the server stops. With
MONGODB_CONNECTION_URL set, database.MongoGuestStore (same methods) is used instead.
Checkout deletes the guest and voids the card. Sessions always live in memory.
"""

import random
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
    name: str = ""  # kept out of the QR, which anyone can read
    # How the robot talks with this guest (set at reception, with the guest's agreement):
    #   A = standard (voice), B = cannot hear or speak (text on screen + keyboard),
    #   C = cannot see the screen (voice only, no keyboard).
    profile: str = "A"
    # Asked by the receptionist at check-in. Biometrics are a special category of personal
    # data (Swiss FADP / GDPR), so the robot enrols only what the guest agreed to.
    consent_face: bool = False
    consent_voice: bool = False
    feature: np.ndarray | None = None
    enrolled_at: str | None = None
    # Answers to the robot's check-in questions (see checkin.py): the secret word only as a
    # salted hash, the open answer as normalised text for loose matching at night.
    secret_hash: bytes | None = None
    secret_salt: bytes | None = None
    answers: dict[str, str] = field(default_factory=dict)
    # Voice template (voice.py): mean of the speaker embeddings recorded at the robot, with consent.
    voice: np.ndarray | None = None
    voice_samples: int = 0
    voice_at: str | None = None
    # Mock booking (booking.py): dates, room type, breakfast. Shown to the stay agent only
    # after this guest is verified at the robot.
    booking: dict = field(default_factory=dict)
    # Single-use spare keys handed out by the robot after a verified "lost key" request (mock).
    spare_keys: int = 0

    @property
    def enrolled(self) -> bool:
        return self.feature is not None


def merge_voice(old: np.ndarray | None, samples: int, new: np.ndarray) -> np.ndarray:
    """Running mean of L2-normalised speaker embeddings, normalised again."""
    total = new if old is None else old * samples + new
    return (total / (np.linalg.norm(total) + 1e-9)).astype(np.float32)


class GuestStore:
    """Guests by user id. Only cards in this store are accepted, so checkout voids a card."""

    def __init__(self):
        self._guests: dict[str, Guest] = {}
        self._lock = Lock()

    def add(
        self,
        card: Card,
        name: str = "",
        consent_face: bool = False,
        consent_voice: bool = False,
        profile: str = "A",
        booking: dict | None = None,
    ) -> Guest:
        with self._lock:
            guest = self._guests[card.user_id] = Guest(card, name, profile, consent_face, consent_voice)
            guest.booking = booking or {}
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

    def add_voice(self, user_id: str, embedding: np.ndarray) -> Guest | None:
        with self._lock:
            guest = self._guests.get(user_id)
            if guest:
                guest.voice = merge_voice(guest.voice, guest.voice_samples, embedding)
                guest.voice_samples += 1
                guest.voice_at = _now()
            return guest

    def save_answer(self, user_id: str, question_id: str, answer: str) -> Guest | None:
        from . import checkin

        with self._lock:
            guest = self._guests.get(user_id)
            if not guest:
                return None
            if question_id == "secret_word":
                guest.secret_salt = checkin.new_salt()
                guest.secret_hash = checkin.hash_secret(answer, guest.secret_salt)
            else:
                guest.answers[question_id] = checkin.normalise(answer)
            return guest

    def in_room(self, room: str) -> list[Guest]:
        with self._lock:
            return [g for g in self._guests.values() if g.card.room == room]

    def add_spare_key(self, user_id: str) -> Guest | None:
        with self._lock:
            guest = self._guests.get(user_id)
            if guest:
                guest.spare_keys += 1
            return guest

    def remove(self, user_id: str) -> bool:
        with self._lock:
            return self._guests.pop(user_id, None) is not None


@dataclass
class EnrollSession:
    """Issued after a valid scan of a card that is not registered yet. Covers the robot
    check-in: the face first, then by profile the voice (A, C) or one booking question (B, and
    A when the voice could not be recorded). Face and voice are only held here, in memory;
    main.enroll_complete saves them once the profile's check has passed."""

    user_id: str
    room: str = ""
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    created: float = field(default_factory=time.monotonic)
    face: np.ndarray | None = None  # SFace feature, held until /complete
    # Liveness for the face (main.enroll_frame): the head-turn challenge, its reference frame (the
    # first straight-ahead one; the others must be the same person) and the matching straight frames.
    live: "VerifySession | None" = None
    live_ref: np.ndarray | None = None
    live_feats: list[np.ndarray] = field(default_factory=list)
    live_attempts: int = 0
    voices: list[np.ndarray] = field(default_factory=list)  # speaker embeddings, held until /complete
    # Key words of the check-in sentence (checkin.short_phrase) and its language.
    voice_words: list[str] = field(default_factory=list)
    voice_lang: str = "en"
    voice_tries: int = 0  # samples checked (config.ENROLL_VOICE_TRIES)
    voice_repeats: int = 0  # samples not counted as a try: speech-to-text failed or heard only noise
    questions: list[str] = field(default_factory=list)
    answered: set[str] = field(default_factory=set)
    correct: int = 0  # how many answers fit the booking (which ones is never told)
    question_ok: bool = False  # all answers fit the booking
    fail_counted: bool = False
    ttl: int = 600  # typing an answer takes a while


def pose_of(yaw: float | None, baseline: float | None = None) -> str:
    """straight / left / right (the person's own left and right), or between / none.
    Without a baseline only "straight" (within YAW_FIRST) or "between" is possible."""
    if yaw is None:
        return "none"
    if baseline is None:
        return "straight" if abs(yaw) <= config.YAW_FIRST else "between"
    turn = yaw - baseline
    if abs(turn) <= config.YAW_STRAIGHT:
        return "straight"
    if turn >= config.YAW_TURNED:
        return "left"
    if turn <= -config.YAW_TURNED:
        return "right"
    return "between"


# Consecutive frames needed to complete each step: the first straight step also gathers
# identity evidence, so it is held longer.
HOLD = {"first": 5, "turn": 2, "last": 3}


def new_challenge() -> list[str]:
    turns = ["left", "right"]
    random.shuffle(turns)
    return ["straight", *turns, "straight"]


@dataclass
class VerifySession:
    """Issued after a valid scan of an enrolled card (and, inside EnrollSession, for the check-in
    face, compared with its own first frame). Liveness + identity:

    - Liveness: the guest completes the steps in `steps` (look straight, turn left/right in a
      random order, look straight). A flat photo or screen cannot turn its head.
    - Identity: straight-ahead frames are compared with the template; at least `min_frames`
      of them and `min_ratio` matching. Straight steps only count frames that match, so the
      same person has to be there before and after the turns.

    Everything must happen within `timeout` seconds of the first frame."""

    user_id: str
    room: str
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    created: float = field(default_factory=time.monotonic)
    started: float | None = None
    timeout: float = config.VERIFY_TIMEOUT
    min_ratio: float = config.VERIFY_MIN_RATIO
    min_frames: int = config.VERIFY_MIN_FRAMES
    steps: list[str] = field(default_factory=new_challenge)
    step: int = 0
    streak: int = 0
    baseline: float | None = None  # the guest's own "straight" yaw, set by the first step
    _first_yaws: list[float] = field(default_factory=list, repr=False)
    frames: int = 0  # straight-ahead frames with a face
    matches: int = 0
    final: dict | None = None
    # Voice: checked when the guest has a voice template (main.verify_voice); up to 3 samples.
    voice_needed: bool = False
    voice_ok: bool = False
    voice_tries: int = 0
    voice_repeats: int = 0  # samples not counted as a try: speech-to-text failed, not the guest
    voice_similarity: float | None = None
    # Key words of the fresh sentence shown on screen (checkin.read_phrase): a lobby recording does not fit.
    voice_words: list[str] = field(default_factory=list)
    voice_lang: str = "en"  # the sentence's language: a hint for speech-to-text
    # Lost card (main.lost_identify): no card, so the face is first compared with the guests of the
    # room; the first matching straight-ahead frame sets user_id, 1:1 from there. A guest without a
    # voice template (type B always) answers one booking question instead of the voice check.
    candidates: list[str] | None = None
    # The guest did not remember the room: candidates are all checked-in guests (1:N), so the best
    # match must also lead the second best by LOST_OPEN_MARGIN (main.pick_by_face).
    open_search: bool = False
    question_needed: bool = False
    question: str | None = None
    question_ok: bool = False
    question_answered: bool = False
    granted: bool = False  # /complete issues one token per session
    fail_counted: bool = False  # counted once towards the guest's failed checks (script 16.1)
    _none_run: int = field(default=0, repr=False)
    _lock: Lock = field(default_factory=Lock, repr=False)

    @property
    def finished(self) -> bool:
        return self.final is not None

    def _hold(self) -> int:
        if self.step == 0:
            return HOLD["first"]
        return HOLD["last"] if self.step == len(self.steps) - 1 else HOLD["turn"]

    def record(self, yaw: float | None, similarity: float | None, faces: int = 1) -> tuple[str, dict]:
        """Adds one frame (yaw None = no face). Returns the frame's pose and the status.
        Every frame must be the guest: straight frames at the full SFace threshold, turned frames
        at a lower one. Two faces in view count as off target; a gap with no face restarts."""
        match = similarity is not None and similarity >= config.SFACE_THRESHOLD
        turn_match = similarity is not None and similarity >= config.VERIFY_TURN_MIN_SIM
        with self._lock:
            if self.started is None:
                self.started = time.monotonic()
            pose = pose_of(yaw, self.baseline)
            if self.finished:
                return pose, self.final
            if pose == "none":
                self._none_run += 1
                if self._none_run >= config.VERIFY_GAP_FRAMES and self.step > 0:
                    self.step, self.streak = 0, 0  # face left the camera: start over (no photo swaps)
            else:
                self._none_run = 0
            if pose == "straight":
                self.frames += 1
                self.matches += match
            expected = self.steps[self.step]
            same_person = match if expected == "straight" else turn_match
            on_target = pose == expected and same_person and faces == 1
            self.streak = self.streak + 1 if on_target else 0
            if self.step == 0:
                self._first_yaws = (self._first_yaws + [yaw])[-self.streak :] if on_target else []
            if self.streak >= self._hold():
                if self.step == 0:
                    self.baseline = round(sum(self._first_yaws) / len(self._first_yaws), 3)
                self.step += 1
                self.streak = 0
            return pose, self._status()

    def status(self) -> dict:
        with self._lock:
            return self._status()

    def _status(self) -> dict:
        if self.final:
            return self.final
        elapsed = 0.0 if self.started is None else time.monotonic() - self.started
        done = self.step >= len(self.steps)
        status = {
            "state": "running",
            "elapsed": round(min(elapsed, self.timeout), 2),
            "seconds": self.timeout,
            "steps": self.steps,
            "step": self.step,
            "baseline": self.baseline,
            "turn_needed": config.YAW_TURNED,
            "frames": self.frames,
            "matches": self.matches,
            "ratio": round(self.matches / self.frames, 3) if self.frames else 0.0,
            "min_ratio": self.min_ratio,
            "min_frames": self.min_frames,
        }
        if not done and elapsed < self.timeout:
            return status
        if not done:
            expected = self.steps[self.step]
            if expected == "straight":
                reason = "Time ran out: I could not see your face looking straight at the camera."
            else:
                reason = f"Time ran out: I asked you to turn your head to your {expected}. A photo or screen cannot do that."
            status |= {"state": "rejected", "liveness": False, "reason": reason}
        elif self.frames < self.min_frames:
            status |= {"state": "rejected", "liveness": True, "reason": f"Only {self.frames} straight-ahead frames; at least {self.min_frames} are needed."}
        elif status["ratio"] < self.min_ratio:
            status |= {"state": "rejected", "liveness": True, "reason": f"At least {self.min_ratio:.0%} of straight-ahead frames must match."}
        else:
            status |= {"state": "accepted", "liveness": True}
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
            self._sessions = {
                k: s for k, s in self._sessions.items() if now - s.created < getattr(s, "ttl", self.TTL)
            }
            self._sessions[session.id] = session
        return session

    def get(self, session_id: str) -> Session | None:
        with self._lock:
            s = self._sessions.get(session_id)
            if s and time.monotonic() - s.created >= getattr(s, "ttl", self.TTL):
                del self._sessions[session_id]  # expired
                return None
            return s

    def remove(self, session_id: str) -> None:
        with self._lock:
            self._sessions.pop(session_id, None)
