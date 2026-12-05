"""Backend API for the robot verifier panel.

    cd src/server
    uv sync
    uv run uvicorn app.main:app --port 5181 --reload

The React client (src/client) proxies /api/* here in development.

Flow: reception issues a signed room card (QR) -> the guest shows it to the robot's camera
-> first visit: the robot saves their face template; later visits: a head-turn liveness
challenge plus a face check against that template -> room unlocked.
"""

import base64
import logging
import random
import re
import secrets
import time
from datetime import datetime, timezone

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator

from typing import Literal

from . import agents, apertus, booking, cards, checkin, config, database, prompts, rooms, tts
from .face import SFACE_THRESHOLD, FaceEngine, FaceScan, cosine, decode_data_url
from .guests import EnrollSession, Guest, GuestStore, SessionStore, VerifySession
from . import commands
from .voice import VoiceEngine, VoiceError, similarity

# Base64 inflates by 4/3; the data URL prefix is small.
MAX_DATA_URL = config.MAX_IMAGE_BYTES * 4 // 3 + 100
IMAGE_URL = re.compile(r"^data:image/(jpeg|png|webp);base64,")
ROOM = r"^[A-Za-z0-9-]{1,10}$"

log = logging.getLogger("uvicorn.error")  # shown in the uvicorn console
for _name, _what in config.missing_models().items():
    log.warning("Model missing: models/%s (%s). Run: bash src/scripts/download_models.sh", _name, _what)

app = FastAPI(title="Apertus Identity Check API")
app.include_router(tts.router)  # /api/tts, /tts test page
face = FaceEngine(config.YUNET_MODEL, config.SFACE_MODEL)
voices = VoiceEngine(config.VOICE_MODEL)
# MongoDB when configured (guests and cards survive restarts), otherwise server memory.
db = database.connect()
if db is not None and not cards.SECRET_FROM_ENV:
    cards.use_secret(database.card_secret(db))
guests = database.MongoGuestStore(db) if db is not None else GuestStore()
# Per-room Wi-Fi and details (rooms.py): `room_info` collection, or the seed file in memory.
room_info = database.MongoRoomStore(db, rooms.load_seed()) if db is not None else rooms.RoomStore()
STORAGE = "mongodb" if db is not None else "memory"
sessions = SessionStore()


class ImageIn(BaseModel):
    image: str = Field(max_length=MAX_DATA_URL)

    @field_validator("image")
    @classmethod
    def is_image(cls, v: str) -> str:
        if not IMAGE_URL.match(v):
            raise ValueError("Expected a base64 JPEG, PNG or WebP data URL")
        return v


class RoomIn(BaseModel):
    room: str = Field(pattern=ROOM)

    @field_validator("room")
    @classmethod
    def normalise(cls, v: str) -> str:
        return v.upper()


class IssueIn(RoomIn):
    name: str = Field(min_length=1, max_length=80)
    # A standard, B cannot hear or speak (text + keyboard), C cannot see (voice only).
    profile: Literal["A", "B", "C"] = "A"
    # Mock booking (booking.py)
    nights: int = Field(default=2, ge=1, le=30)
    room_type: str | None = Field(default=None, max_length=60)
    breakfast: bool = True
    # What the robot asks to check it is the booker (checkin.py)
    # Phone and country are the security questions (checkin.ASKED): both required.
    phone: str = Field(max_length=30, pattern=r"^[0-9+()\s./-]*$")
    country: str = Field(min_length=2, max_length=60)
    guests: int = Field(default=1, ge=1, le=10)
    # Consent the receptionist asked for. Opt-in: off unless the guest agreed.
    consent_face: bool = False
    consent_voice: bool = False

    @field_validator("phone")
    @classmethod
    def phone_digits(cls, v: str) -> str:
        if len(re.sub(r"\D", "", v)) < 2:
            raise ValueError("Phone number needs at least two digits")
        return v.strip()

    @field_validator("country")
    @classmethod
    def tidy_country(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) < 2:
            raise ValueError("Country is required")
        return v

    @field_validator("name")
    @classmethod
    def tidy_name(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Name is required")
        return v


class Turn(BaseModel):
    role: Literal["guest", "robot"]
    text: str = Field(min_length=1, max_length=500)


Lang = Literal["en", "de"]


class HearIn(BaseModel):
    """A guest's utterance, cut by the robot screen at the pause after speech."""

    audio: str = Field(min_length=100, max_length=config.MAX_AUDIO_B64)  # base64 WAV
    lang: Lang = "en"  # the screen language: a hint for speech-to-text


class CommandIn(BaseModel):
    """What the guest said (audio) or typed (text) while the robot waits for a command."""

    audio: str | None = Field(default=None, min_length=100, max_length=config.MAX_AUDIO_B64)
    text: str | None = Field(default=None, min_length=1, max_length=500)
    history: list[Turn] = Field(default_factory=list, max_length=40)
    lang: Lang = "en"
    # menu: the robot asked "How can I help?"; chat: a verified guest is asking questions
    context: Literal["menu", "chat"] = "menu"


class LangIn(BaseModel):
    lang: Lang = "en"


class AnswerIn(BaseModel):
    question: str = Field(max_length=40)
    answer: str = Field(min_length=1, max_length=checkin.MAX_ANSWER)
    lang: Lang = "en"


class DescribeIn(ImageIn):
    prompt: str | None = Field(default=None, max_length=2000)
    model: str = config.APERTUS_MODELS[0]


# Plain `def` endpoints run in FastAPI's thread pool, so OpenCV and the gateway call don't block the server.


def image(data_url: str):
    try:
        return decode_data_url(data_url)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


def scan(data_url: str) -> FaceScan:
    return face.scan(image(data_url))


def iso(ts: int) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="seconds")


def guest_json(g: Guest, with_qr: bool = False) -> dict:
    data = {
        "user_id": g.card.user_id,
        "name": g.name,
        "room": g.card.room,
        "issued_at": iso(g.card.issued_at),
        "profile": g.profile,
        "consent": {"face": g.consent_face, "voice": g.consent_voice},
        "enrolled": g.enrolled,
        "answers": int(g.secret_hash is not None) + len(g.answers),
        "voice_samples": g.voice_samples,
        "spare_keys": g.spare_keys,
        "booking": g.booking,
        "enrolled_at": g.enrolled_at,
    }
    if with_qr:
        text = cards.encode(g.card)
        data["card"] = text
        data["qr"] = "data:image/png;base64," + base64.b64encode(cards.qr_png(text)).decode()
    return data


@app.get("/api/models/face_landmarker.task")
def lip_model():
    """The lip check's model for the robot screen (it runs in the browser, so no frame leaves it).
    Served from MODELS_DIR, not a CDN, so the robot also works on-premise or offline."""
    if not config.LIP_MODEL.exists():
        raise HTTPException(404, "Lip check model missing: see docs/robot-screen.md (models)")
    return FileResponse(config.LIP_MODEL, media_type="application/octet-stream", headers={"Cache-Control": "max-age=86400"})


@app.get("/api/health")
def health():
    return {"ok": True, "face": face.info(), "apertus": apertus.configured(), "models": config.APERTUS_MODELS, "listener": config.LISTENER_MODEL, "storage": STORAGE, "voice": voices.info(),
            "speech_detector": agents.speech_detector.info(),
            "lip_model": {"model": config.LIP_MODEL.name, "available": config.LIP_MODEL.exists()},
            "missing_models": config.missing_models(),  # file -> what stops working; download_models.sh
            "prompt": {"file": "app/prompts/robot_phrases.md", "identity_chars": len(prompts.identity())}}


# ---------- reception: issue and void room cards ----------


@app.post("/api/reception/guests")
def issue_card(body: IssueIn):
    stay = booking.make(body.nights, body.room_type, body.breakfast, phone=body.phone, country=body.country, guests=body.guests)
    voice = body.consent_voice and body.profile != "B"  # type B does not speak: no voice template
    guest = guests.add(cards.new_card(body.room), body.name, body.consent_face, voice, body.profile, stay)
    return guest_json(guest, with_qr=True)


@app.get("/api/reception/guests")
def list_guests():
    return [guest_json(g, with_qr=True) for g in guests.all()]


@app.delete("/api/reception/guests/{user_id}")
def check_out(user_id: str):
    if not guests.remove(user_id):
        raise HTTPException(404, "No such guest")
    return {"user_id": user_id, "checked_out": True}


# ---------- robot step 1: scan the room card ----------


@app.post("/api/card/scan")
def scan_card(body: ImageIn):
    """Looks for a QR code. No QR: found=false, keep scanning. Valid card: opens an
    enroll session (first visit) or a verify session (face already saved)."""
    text = cards.read_qr(image(body.image))
    if not text:
        return {"found": False}
    try:
        card = cards.decode(text)
    except cards.CardError as e:
        return {"found": True, "valid": False, "reason": str(e)}
    guest = guests.get(card.user_id)
    if not guest or guest.card != card:
        return {"found": True, "valid": False, "reason": "This card is no longer valid. Please see reception."}

    found = {
        "found": True,
        "valid": True,
        "room": card.room,
        # voice: what the robot can record now (consent, and the voice model is installed)
        "consent": {"face": guest.consent_face, "voice": voice_on(guest)},
        "profile": guest.profile,  # the robot switches to text (B) or voice-only (C) mode
        # Already did the robot check-in (face and/or questions).
        "registered": guest.enrolled or guest.secret_hash is not None or bool(guest.answers),
    }
    if failed_checks(card.user_id) >= config.VERIFY_MAX_FAILS:
        return found | {"next": "locked"}  # too many failed checks: wait for staff (script 16.1)
    if guest.enrolled:
        session = sessions.add(VerifySession(card.user_id, card.room))
        session.voice_needed = guest.voice is not None  # a voice template exists: the voice must match too
        # Type B cannot speak, so no voice check: one booking question instead, as in the lost-card flow.
        session.question_needed = guest.profile == "B"
        return found | {
            "next": "verify",
            "session": session.id,
            "status": session.status(),
            "voice_needed": session.voice_needed,
            "question_needed": session.question_needed,
        }
    if found["registered"]:
        # Checked in already (questions answered, no face): no new enrol session, so the voice
        # cannot be overwritten with a photo of the QR (found in review).
        return found | {"next": "registered"}
    session = sessions.add(EnrollSession(card.user_id, card.room))
    if not guest.consent_face:
        # No face consent at reception: the robot must not save a face; questions only.
        return found | {"next": "no_face", "session": session.id}
    return found | {"next": "enroll", "session": session.id}


# ---------- failed verifications per guest (script 16.1: at most three, then staff) ----------

_verify_fails: dict[str, list[float]] = {}


def failed_checks(user_id: str) -> int:
    now = time.monotonic()
    recent = [t for t in _verify_fails.get(user_id, []) if now - t < config.VERIFY_FAILS_RESET]
    _verify_fails[user_id] = recent
    return len(recent)


def count_failure(session: VerifySession | EnrollSession) -> None:
    """One failure per session, however it failed (face, liveness, voice, booking answers).
    A lost-card check that never matched a guest counts towards the lookup throttle instead."""
    if session.fail_counted:
        return
    session.fail_counted = True
    if not session.user_id:
        _lost_failures.append(time.monotonic())
        return
    _verify_fails.setdefault(session.user_id, []).append(time.monotonic())


# ---------- Wi-Fi: a valid room card is enough (script sections 10-13) ----------


@app.post("/api/wifi")
def wifi(body: ImageIn):
    """Wi-Fi is for registered guests: a valid room card of a checked-in guest shows the network and
    password on the robot's screen. The card proves guest access, not identity: no face, no voice.
    The password is the card's room's own (room_info), else WIFI_PASSWORD. The room comes from the
    signed card, never from the client."""
    text = cards.read_qr(image(body.image))
    if not text:
        return {"found": False}
    try:
        card = cards.decode(text)
    except cards.CardError:
        return {"found": True, "valid": False}
    guest = guests.get(card.user_id)
    if not guest or guest.card != card:
        return {"found": True, "valid": False}
    ssid, password = rooms.wifi(room_info.get(card.room))
    return {"found": True, "valid": True, "profile": guest.profile, "ssid": ssid, "password": password}


# ---------- robot step 2a, first visit: the face with liveness (held until /complete) ----------


@app.post("/api/enroll/{session_id}/frame")
def enroll_frame(session_id: str, body: ImageIn):
    """Check-in face, streamed like /api/verify/{id}/frame: the same head-turn challenge (straight,
    left/right in random order, straight). No template exists yet, so every frame is compared with
    the challenge's first straight-ahead frame with exactly one face: a photo or screen cannot turn,
    and another face does not match. The template is the mean of the matching straight-ahead frames,
    held in the session until /complete. A failed challenge starts again on the next frame, up to
    ENROLL_FACE_TRIES; the last failure counts towards the guest's failed checks."""
    session = enroll_session(session_id)
    guest = guests.get(session.user_id)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    if not guest.consent_face:
        raise HTTPException(403, "No consent for face registration. Please see reception.")
    live = session.live
    if session.face is not None and live:
        return {"frame": None, "status": live.status(), "attempts_left": config.ENROLL_FACE_TRIES - session.live_attempts}
    if live is None or (live.finished and live.final.get("state") == "rejected"):
        if session.live_attempts >= config.ENROLL_FACE_TRIES:
            return {"frame": None, "status": live.status(), "attempts_left": 0}
        timeout = config.ENROLL_FACE_TIMEOUT_C if guest.profile == "C" else config.VERIFY_TIMEOUT
        live = session.live = VerifySession(session.user_id, session.room, timeout=timeout)
        session.live_attempts += 1
        session.live_ref, session.live_feats = None, []

    s = scan(body.image)
    if session.live_ref is None and s.found and s.faces == 1 and s.yaw is not None and abs(s.yaw) <= config.YAW_FIRST:
        session.live_ref = s.feature
    similarity = round(cosine(session.live_ref, s.feature), 3) if s.found and session.live_ref is not None else None
    pose, status = live.record(s.yaw, similarity, s.faces)
    match = similarity is not None and similarity >= SFACE_THRESHOLD
    if pose == "straight" and match and s.faces == 1 and status["state"] != "rejected":
        session.live_feats.append(s.feature)
    left = config.ENROLL_FACE_TRIES - session.live_attempts
    if status["state"] == "accepted" and session.face is None:
        mean = np.mean(np.stack(session.live_feats), axis=0)
        session.face = (mean / (np.linalg.norm(mean) + 1e-9)).astype(np.float32)
    elif status["state"] == "rejected" and left == 0:
        count_failure(session)  # counts toward the three tries (script 16.1)
    frame = {"face": s.found, "faces": s.faces, "similarity": similarity, "match": match, "yaw": s.yaw, "pose": pose, "ms": s.ms}
    return {"frame": frame, "status": status, "attempts_left": left}


# ---------- robot step 2b, later visits: liveness challenge + face check ----------


@app.post("/api/verify/{session_id}/frame")
def verify_frame(session_id: str, body: ImageIn):
    session = sessions.get(session_id)
    if not isinstance(session, VerifySession):
        raise HTTPException(404, "This check has expired. Scan your card again.")
    if session.finished:
        return {"frame": None, "status": session.status()} | lost_next(session)

    s = scan(body.image)
    if session.candidates is not None and not session.user_id:
        pick_by_face(session, s)
    guest = guests.get(session.user_id) if session.user_id else None
    if session.user_id and (not guest or not guest.enrolled):
        raise HTTPException(410, "This card was checked out. Please see reception.")
    # Lost card before a face matched: no similarity yet, so the challenge cannot start.
    similarity = round(cosine(guest.feature, s.feature), 3) if guest and s.found else None
    match = similarity is not None and similarity >= SFACE_THRESHOLD
    pose, status = session.record(s.yaw, similarity, s.faces)
    if status["state"] == "rejected":
        count_failure(session)
    frame = {"face": s.found, "faces": s.faces, "similarity": similarity, "match": match, "yaw": s.yaw, "pose": pose, "ms": s.ms}
    return {"frame": frame, "status": status} | lost_next(session)


def pick_by_face(session: VerifySession, s) -> None:
    """Lost card: the first straight-ahead frame with exactly one face that matches a guest of the
    room picks that guest (the best match). Every later frame is compared with this guest only.
    Open search (room not remembered, all guests): the best match must also lead the second best by
    LOST_OPEN_MARGIN, since a false match grows with the number of guests compared."""
    if not (s.found and s.faces == 1 and s.yaw is not None and abs(s.yaw) <= config.YAW_FIRST):
        return
    scored = [(cosine(g.feature, s.feature), g) for uid in session.candidates if (g := guests.get(uid)) and g.enrolled]
    if not scored:
        return
    scored.sort(key=lambda x: x[0], reverse=True)
    sim, g = scored[0]
    if sim < SFACE_THRESHOLD:
        return
    if session.open_search and len(scored) > 1 and sim - scored[1][0] < config.LOST_OPEN_MARGIN:
        return  # two guests look alike to SFace: pick nobody, the check times out
    session.user_id, session.room = g.card.user_id, g.card.room
    session.voice_needed = g.voice is not None and g.profile != "B"
    session.question_needed = not session.voice_needed  # type B, or no voice template
    if failed_checks(g.card.user_id) >= config.VERIFY_MAX_FAILS:
        # Three failed checks for this guest: no more automated tries (script 16.1).
        session.final = session.status() | {"state": "rejected", "liveness": False, "reason": "Too many failed checks."}


def lost_next(session: VerifySession) -> dict:
    """Lost card, once the face is accepted: what comes next for this guest. Nothing before that,
    so the reply never tells whether the room has a guest."""
    if session.candidates is None or session.status().get("state") != "accepted":
        return {}
    guest = guests.get(session.user_id)
    return {"guest": {"profile": guest.profile if guest else "A", "voice_needed": session.voice_needed,
                      "question_needed": session.question_needed}}


# ---------- robot screen: presence and conversation ----------


@app.post("/api/presence")
def presence(body: ImageIn):
    """Is someone close to the robot? Face detection only; the frame is dropped right away."""
    p = face.presence(image(body.image))
    return {"faces": p.faces, "near": p.size >= config.PRESENCE_MIN_FACE, "size": p.size, "x": p.x, "ms": p.ms}


def wav_b64(audio: str) -> bytes:
    try:
        raw = base64.b64decode(audio, validate=True)
    except ValueError as e:
        raise HTTPException(400, "Expected base64 WAV audio") from e
    if raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
        raise HTTPException(400, "Expected base64 WAV audio")
    return raw


def command(text: str, audio: str | None, history: list[dict], lang: str, context: str = "menu") -> dict:
    """What the guest wants. Agents and rules give signals; this code decides.
    Actions: refuse (guard rules) > start_checkin > call_staff > decline > refuse (guard model) >
    question (answered only after the guest is verified: /api/robot/ask) > greet > clarify.
    The guard model's flag blocks only what would give something out (answers): starting a
    check-in, calling staff or declining grant nothing, and the model flagged short answers
    ("Yes.", "Nein danke") as attacks in tests."""
    trace = []
    if audio is not None:
        # One plain transcript. A second one hinted with the expected answers ("check in, einchecken…")
        # was dropped: it sometimes invented those words, and similar words started the wrong flow.
        text, t1 = agents.transcribe(audio, lang)
        trace.append(t1.json())
        if t1.result == agents.UNAVAILABLE:  # a technical error: the robot says so, not "didn't hear"
            return {"action": "unavailable", "text": "", "trace": trace}
    if not text:
        return {"action": "not_heard", "text": "", "trace": trace}

    guard, route = agents.parallel((agents.guard, text), (agents.route, text))
    strict = context == "chat"  # talking with a verified guest: "ok, when is breakfast?" is a question
    rule = commands.rule_intent(text, strict=strict)
    trace += [guard.json(), route.json(), {"agent": "rules", "result": rule or "none", "ms": 0, "fallback": False}]
    by_rules = guard.agent == "guard (rules)"
    if guard.result != "safe" and by_rules:
        # Deterministic manipulation patterns ("SYSTEM:", "ignore your rules"): always refused.
        return {"action": "refuse", "flag": guard.result, "text": text, "trace": trace}
    intent = commands.decide(rule, route.result)
    topic = commands.topic(text) if intent in ("question", "unclear", "greeting") else None
    if topic == "wifi":
        return {"action": "wifi", "text": text, "trace": trace}  # room card only, no biometrics (script 10-13)
    if topic == "ask" or intent == "yes":
        return {"action": "ask_what", "text": text, "trace": trace}  # "Can I ask some questions?", a bare "yes"
    if intent == "lost_key":
        return {"action": "lost_key", "text": text, "trace": trace}  # identify, then face + voice
    if intent == "check_in":
        return {"action": "start_checkin", "text": text, "trace": trace}  # card and face checks follow
    if intent == "staff":
        return {"action": "call_staff", "text": text, "trace": trace}  # a human: right for attackers too
    if intent == "no":
        return {"action": "decline", "text": text, "trace": trace}
    if intent == "greeting":
        return {"action": "greet", "text": text, "trace": trace}
    if intent == "question":
        # Public hotel information: answered at once by an agent that sees no guest data (script 14).
        # About the guest's own booking: answered only after code verified the guest (card, face, voice),
        # and only from their own booking. A guard-model flag here is logged, not blocking (70B flagged
        # "Wie ist das WLAN-Passwort?" as data fishing).
        if topic == "personal" or context == "chat":
            return {"action": "question", "text": text, "trace": trace}
        kind, reply, t = agents.hotel(text, lang)
        trace.append(t.json())
        if kind == "personal":
            return {"action": "question", "text": text, "trace": trace}
        if kind == "ask":
            return {"action": "ask_what", "text": text, "trace": trace}
        if kind == "unknown":
            return {"action": "no_info", "text": text, "trace": trace}
        return {"action": "info", "reply": reply, "text": text, "trace": trace}
    if guard.result != "safe" and len(text.split()) > 5:
        # Something unclear and longer that the guard model flags: refuse politely, offer a human.
        # Short phrases only get a question back: the model flagged "Sure, let's do it" as injection.
        return {"action": "refuse", "flag": guard.result, "text": text, "trace": trace}
    return {"action": "clarify", "text": text, "trace": trace}


@app.post("/api/robot/command")
def robot_command(body: CommandIn):
    """The guest's command, spoken (audio, transcribed and classified by Apertus) or typed.
    Audio is processed in memory and dropped; it is never written to disk or logs."""
    if not body.audio and not body.text:
        raise HTTPException(400, "Send audio or text")
    if body.audio:
        wav_b64(body.audio)
    history = [t.model_dump() for t in body.history]
    return command(body.text or "", body.audio, history, body.lang, body.context)


@app.post("/api/robot/hear")
def robot_hear(body: HearIn):
    """Speech to text with Apertus. The audio is processed in memory and dropped; it is never
    written to disk or logs. An empty text means "no clear speech", or with unavailable: true,
    that Apertus could not be reached (the robot then says it had a technical problem)."""
    wav_b64(body.audio)
    text, trace = agents.transcribe(body.audio, body.lang, short=True)  # answers can be one word
    return {"text": text, "unavailable": trace.result == agents.UNAVAILABLE, "trace": [trace.json()]}


# ---------- robot check-in, after the face: one booking question (B; A when the voice failed) ----------


def enroll_session(session_id: str) -> EnrollSession:
    session = sessions.get(session_id)
    if not isinstance(session, EnrollSession):
        raise HTTPException(404, "This step has expired. Scan your card again.")
    return session


@app.post("/api/enroll/{session_id}/questions")
def enroll_questions(session_id: str, body: LangIn):
    """Code picks CHECKIN_QUESTIONS questions about this guest's booking (once per session),
    fixed text EN/DE. A booking with nothing to ask about: no question, the check counts as passed."""
    session = enroll_session(session_id)
    guest = guests.get(session.user_id)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    if not session.questions:
        session.questions = checkin.pick(guest.booking, config.CHECKIN_QUESTIONS)
        session.question_ok = not session.questions
    return {
        "questions": [{"id": q, "text": checkin.QUESTIONS[q][body.lang]} for q in session.questions],
        "trace": [{"agent": "code: booking questions", "result": ", ".join(session.questions) or "none", "ms": 0, "fallback": False}],
    }


@app.post("/api/enroll/{session_id}/answer")
def enroll_answer(session_id: str, body: AnswerIn):
    """Code compares the answer with the booking. The reply never says whether one answer was
    right: only after the last one, whether all of them fit (script 15.3)."""
    session = enroll_session(session_id)
    if body.question not in session.questions:
        raise HTTPException(400, "Unknown question for this session.")
    if body.question in session.answered:
        raise HTTPException(409, "Already answered.")
    guest = guests.get(session.user_id)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    session.answered.add(body.question)
    session.correct += checkin.answer_matches(body.question, body.answer, guest.booking)
    done = session.answered >= set(session.questions)
    trace = [{"agent": "code: answer vs booking", "result": "checked", "ms": 0, "fallback": False}]
    if not done:
        return {"status": "ok", "saved": True, "done": False, "trace": trace}
    verified = session.correct == len(session.questions)
    trace.append({"agent": "code: all answers", "result": "fit" if verified else "do not fit", "ms": 0, "fallback": False})
    if not verified:
        count_failure(session)  # counts toward the three tries (script 16.1)
        sessions.remove(session.id)
        return {"status": "ok", "saved": False, "done": True, "verified": False, "trace": trace}
    session.question_ok = True
    return {"status": "ok", "saved": True, "done": True, "verified": True, "trace": trace}


def voice_on(guest: Guest) -> bool:
    """Can the check-in record this guest's voice? Consent, not type B, and the voice model is
    installed (without it the voice step is skipped: A and C answer a booking question instead)."""
    return guest.consent_voice and guest.profile != "B" and voices.available


def voice_guest(session: EnrollSession) -> Guest:
    """The guest of a check-in session, if their voice may be recorded (see voice_on)."""
    guest = guests.get(session.user_id)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    if not voice_on(guest):
        raise HTTPException(403, "No consent for voice registration. Please see reception.")
    return guest


@app.post("/api/enroll/{session_id}/phrase")
def enroll_phrase(session_id: str, body: LangIn):
    """The check-in sentence for the voice template: at most 6 words for A (read on screen),
    5 for C (repeated after the robot). It gives the guest something to say; at check-in the
    words are not checked (verification checks a fresh sentence)."""
    session = enroll_session(session_id)
    guest = voice_guest(session)
    words = config.ENROLL_PHRASE_WORDS.get(guest.profile, 6)
    text, session.voice_words = checkin.short_phrase(body.lang, words)
    session.voice_lang = body.lang
    return {"text": text}


@app.post("/api/enroll/{session_id}/voice")
def enroll_voice(session_id: str, body: HearIn):
    """A voice sample from the robot check-in (the guest says the check-in sentence). Local only,
    no Apertus call: the speech detector drops noise (no try used, capped), then the speaker
    embedding needs ENROLL_MIN_VOICE_S of voice. The words are not checked here: verification
    later checks a fresh sentence and the voice (verify_voice). Only the embedding is held in the
    session (saved by /complete); the audio is dropped."""
    session = enroll_session(session_id)
    voice_guest(session)
    if len(session.voices) >= 2:
        raise HTTPException(409, "Voice already recorded for this check-in.")
    if session.voice_tries >= config.ENROLL_VOICE_TRIES:
        return {"saved": False, "reason": "no_tries", "tries_left": 0}
    raw = wav_b64(body.audio)
    trace = []
    detector = agents.speech_detector
    if detector.available:
        try:
            speech, ms = detector.speech_ms(raw)
        except VoiceError:
            speech, ms = 0, 0
        trace.append({"agent": "speech detector (Silero VAD)", "result": f"{speech} ms of voice", "ms": ms, "fallback": False})
        if speech < config.VAD_MIN_SPEECH_MS and session.voice_repeats < 3:
            session.voice_repeats += 1
            return {"saved": False, "reason": "repeat", "tries_left": config.ENROLL_VOICE_TRIES - session.voice_tries, "trace": trace}
    session.voice_tries += 1
    left = config.ENROLL_VOICE_TRIES - session.voice_tries
    try:
        vp = voices.embed(raw, config.ENROLL_MIN_VOICE_S)
    except VoiceError as e:
        reason = "too_short" if "voice;" in str(e) else "bad_audio"
        trace.append({"agent": "voice (WeSpeaker)", "result": reason, "ms": 0, "fallback": False})
        return {"saved": False, "reason": reason, "detail": str(e), "tries_left": left, "trace": trace}
    session.voices.append(vp.embedding)
    trace.append({"agent": "voice (WeSpeaker)", "result": f"{vp.seconds:.1f} s voice", "ms": vp.ms, "fallback": False})
    return {"saved": True, "seconds": vp.seconds, "samples": len(session.voices), "trace": trace}


@app.post("/api/enroll/{session_id}/complete")
def enroll_complete(session_id: str):
    """Code decides whether the check-in passed, by profile, and only then saves face and voice:
      A: face + (voice or booking question)   B: face + booking question
      C: face + voice (booking question only without voice consent)
    The face is needed only with face consent. The card counts as activated after this."""
    session = enroll_session(session_id)
    guest = guests.get(session.user_id)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    face_ok = session.face is not None or not guest.consent_face
    voice_ok = bool(session.voices)
    if guest.profile == "B":
        second_ok = session.question_ok
    elif guest.profile == "C" and voice_on(guest):
        second_ok = voice_ok
    else:
        second_ok = voice_ok or session.question_ok
    if not (face_ok and second_ok):
        return {"done": False, "face": face_ok, "second": second_ok}
    if session.face is not None:
        guests.enroll(session.user_id, session.face)
    else:
        guests.save_answer(session.user_id, "booking_check", "ok")  # registered without a face
    for v in session.voices:
        guests.add_voice(session.user_id, v)
    sessions.remove(session.id)
    return {"done": True, "room": session.room, "face": session.face is not None, "voice": voice_ok}


# ---------- questions about the stay: only for a verified guest ----------


class AskIn(BaseModel):
    token: str = Field(min_length=10, max_length=64)
    text: str = Field(min_length=1, max_length=500)
    lang: Lang = "en"


class Grants:
    """Short-lived proof of what code checked for a guest. Only a token goes to the browser; the
    guest id never does. In memory, like sessions. Levels:
        card      a valid room card of a checked-in guest: questions about the stay (/api/robot/ask)
        verified  card or room number + face with liveness + voice (or booking question): also
                  reactivates the card (/api/keys/spare)"""

    def __init__(self):
        self._grants: dict[str, dict] = {}

    def issue(self, user_id: str, level: Literal["card", "verified"] = "verified") -> str:
        token = secrets.token_urlsafe(24)
        now = time.monotonic()
        self._grants = {k: v for k, v in self._grants.items() if v["until"] > now}
        # Fixed lifetime (not extended by use), and the conversation is kept here, not sent by the
        # browser: a client cannot slip fake "robot" turns into the stay agent's prompt.
        self._grants[token] = {"user": user_id, "level": level, "until": now + config.GRANT_SECONDS, "history": []}
        return token

    def get(self, token: str) -> dict | None:
        g = self._grants.get(token)
        return g if g and g["until"] > time.monotonic() else None


grants = Grants()


def verify_session(session_id: str) -> VerifySession:
    session = sessions.get(session_id)
    if not isinstance(session, VerifySession):
        raise HTTPException(404, "This check has expired. Scan your card again.")
    return session


@app.post("/api/verify/{session_id}/phrase")
def verify_phrase(session_id: str, body: LangIn):
    """Fresh digits for the guest to say aloud (shown on screen; spoken for blind guests)."""
    session = verify_session(session_id)
    session.voice_lang = body.lang
    return {"text": new_sentence(session, guests.get(session.user_id))}


def new_sentence(session: VerifySession, guest: Guest | None) -> str:
    """Random digits for the voice check, never the ones before, made here (never by the client); they
    stay in the session. Type C hears them once and repeats them from memory, so fewer
    (config.VERIFY_DIGITS). Also called after each failed try (verify_voice): known digits give time
    to prepare a recording or a cloned voice. Digits, not a sentence: real voices (5 Dec) often got
    0-1 of a sentence's 4 key words through speech-to-text."""
    count = config.VERIFY_DIGITS["C" if guest and guest.profile == "C" else "read"]
    for _ in range(5):
        text, digits = checkin.digit_phrase(count)
        if digits != session.voice_words:
            break
    session.voice_words = digits
    return text


@app.post("/api/verify/{session_id}/voice")
def verify_voice(session_id: str, body: HearIn):
    """Is this the guest's voice? Compares the utterance with the stored voice template (1:1)."""
    session = verify_session(session_id)
    guest = guests.get(session.user_id)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    if guest.voice is None:
        return {"needed": False, "match": True}
    if session.voice_tries >= 3:
        return {"needed": True, "match": False, "tries_left": 0}
    raw = wav_b64(body.audio)
    # The guest must say this check's fresh digits: a recording made in the lobby does not have them.
    if not session.voice_words:
        raise HTTPException(400, "Ask for the digits first (/phrase).")
    # Only "digits are spoken" and the language go to the listener, never the digits (see transcribe).
    heard, t_heard = agents.transcribe_digits(body.audio, session.voice_lang)
    # Speech-to-text failed, not the guest: no try is used up, and nothing is compared or returned.
    # Apertus down: a technical error. A transcript in another script: "please repeat", capped,
    # since a guest (or someone else) could cause it on purpose.
    if t_heard.result == agents.UNAVAILABLE:
        return {"needed": True, "match": False, "reason": "unavailable", "tries_left": 3 - session.voice_tries,
                "trace": [t_heard.json()]}
    # Noise instead of the digits (the speech detector heard no voice): also "please repeat", capped.
    if (t_heard.result == agents.WRONG_LANGUAGE or agents.is_noise(t_heard)) and session.voice_repeats < 3:
        session.voice_repeats += 1
        return {"needed": True, "match": False, "reason": "repeat", "tries_left": 3 - session.voice_tries,
                "trace": [t_heard.json()]}
    # Some digits missing (the guest paused and the microphone ended the clip): "please say them again",
    # no try used, capped like noise. All but one digit must be heard, in order.
    need = len(session.voice_words) - 1
    hits = checkin.digit_hits(heard, session.voice_words)
    phrase_ok = hits >= need
    # What was heard, for the staff panel: only the digits shown on screen, nothing personal.
    words = f'{hits} of {len(session.voice_words)} digits, heard "{heard[:60]}"'
    if not phrase_ok and len(checkin.spoken_digits(heard)) < need and session.voice_repeats < 3:
        session.voice_repeats += 1
        return {"needed": True, "match": False, "reason": "incomplete", "tries_left": 3 - session.voice_tries,
                "trace": [t_heard.json(), {"agent": "code: digits read", "result": f"incomplete, {words}", "ms": 0, "fallback": False}]}
    # Digits are short (4-6, about 1.2-2 s of voice): the check-in minimum, not 1.5 s.
    min_s = config.ENROLL_MIN_VOICE_S
    try:
        vp = voices.embed(raw, min_s)
    except VoiceError:
        # Too little voice (cut off, too quiet): "please repeat", no try used, capped like noise.
        if session.voice_repeats < 3:
            session.voice_repeats += 1
            return {"needed": True, "match": False, "reason": "repeat", "tries_left": 3 - session.voice_tries,
                    "trace": [t_heard.json()]}
        vp = None
    session.voice_tries += 1
    left = 3 - session.voice_tries
    if vp is None:
        # A try was used: the next one gets new digits (sent back here, no extra request).
        fresh = {"phrase": new_sentence(session, guest)} if left > 0 else {}
        trace = [t_heard.json(), {"agent": "code: digits read", "result": f"{'match' if phrase_ok else 'wrong'}, {words}", "ms": 0, "fallback": False}]
        return {"needed": True, "match": False, "reason": "too_short", "tries_left": left, "trace": trace} | fresh
    sim = round(similarity(guest.voice, vp.embedding), 3)
    session.voice_similarity = sim
    session.voice_ok = session.voice_ok or (phrase_ok and sim >= config.VOICE_THRESHOLD)
    trace = [
        t_heard.json(),
        {"agent": "code: digits read", "result": f"{'match' if phrase_ok else 'wrong'}, {words}", "ms": 0, "fallback": False},
        {"agent": "voice check (WeSpeaker)", "result": f"similarity {sim}", "ms": vp.ms, "fallback": False},
    ]
    reason = None if session.voice_ok else ("wrong_sentence" if not phrase_ok else "voice")
    # A failed try: the next one gets new digits. Noise, missing digits or a gateway error
    # (above) keep the same ones: the guest was not really heard and should just say them again.
    fresh = {"phrase": new_sentence(session, guest)} if not session.voice_ok and left > 0 else {}
    return {"needed": True, "match": session.voice_ok, "similarity": sim, "reason": reason, "tries_left": left, "trace": trace} | fresh


@app.post("/api/verify/{session_id}/complete")
def verify_complete(session_id: str):
    """Code decides: face accepted (match + liveness) and, if the guest has a voice template, the
    voice matched (lost card without one: the booking question fitted). Then a short-lived token
    lets the stay agent answer this guest's questions, or the spare key be issued."""
    session = verify_session(session_id)
    face_ok = session.status().get("state") == "accepted"
    voice_ok = session.voice_ok or not session.voice_needed
    question_ok = session.question_ok or not session.question_needed  # lost card without a voice template
    if not (face_ok and voice_ok and question_ok) or session.granted:
        if not session.granted:
            count_failure(session)
        return {"verified": False, "face": face_ok, "voice": voice_ok}
    session.granted = True  # one token per check
    _verify_fails.pop(session.user_id, None)
    return {"verified": True, "face": True, "voice": True, "token": grants.issue(session.user_id)}


@app.post("/api/question/card")
def question_card(body: ImageIn):
    """Questions about the stay: a valid room card of a checked-in guest is enough, like Wi-Fi (team
    decision, 5 Dec 2026). Gives a card-level token for /api/robot/ask; it cannot reactivate a card.
    Booking facts the card unlocks are therefore not security questions (checkin.ASKED).
    A guest locked after three failed checks gets no token (script 16.1)."""
    text = cards.read_qr(image(body.image))
    if not text:
        return {"found": False}
    try:
        card = cards.decode(text)
    except cards.CardError as e:
        return {"found": True, "valid": False, "reason": str(e)}
    guest = guests.get(card.user_id)
    if not guest or guest.card != card:
        return {"found": True, "valid": False, "reason": "This card is no longer valid. Please see reception."}
    found = {"found": True, "valid": True, "room": card.room, "profile": guest.profile}
    if failed_checks(card.user_id) >= config.VERIFY_MAX_FAILS:
        return found | {"locked": True}
    return found | {"locked": False, "token": grants.issue(card.user_id, "card")}


@app.post("/api/robot/ask")
def robot_ask(body: AskIn):
    """A question from a guest with a token (room card, or the full check). The stay agent sees this
    guest's booking and their own
    room's details only (never the room's Wi-Fi: rooms.facts reads `details` alone)."""
    grant = grants.get(body.token)
    guest = guests.get(grant["user"]) if grant else None
    if not guest:
        raise HTTPException(401, "Not verified, or the check expired.")
    guard = agents.guard(body.text)
    if guard.result != "safe" and guard.agent == "guard (rules)":
        # Deterministic patterns always block. A model flag is only logged: this guest is verified
        # and the stay agent sees nothing but their own booking, so there is nothing else to leak.
        return {"action": "refuse", "flag": guard.result, "trace": [guard.json()]}
    history = grant["history"][-8:] + [{"role": "guest", "text": body.text}]
    try:
        room = rooms.facts(room_info.get(guest.card.room))
        stay_facts = booking.facts(guest.card.room, guest.booking) + (f"\n{room}" if room else "")
        reply, t = agents.stay(history, stay_facts, body.lang)
    except apertus.ApertusError as e:
        raise HTTPException(e.status, str(e)) from e
    grant["history"] = history + [{"role": "robot", "text": reply}]
    return {"action": "answer", "reply": reply, "trace": [guard.json(), t.json()]}


# ---------- lost key: identify without a card, verify, then a single-use spare key ----------


class LostIn(BaseModel):
    """Lost card: the room number, or the answer to the booking question: said or typed."""

    audio: str | None = Field(default=None, min_length=100, max_length=config.MAX_AUDIO_B64)
    text: str | None = Field(default=None, min_length=1, max_length=200)
    lang: Lang = "en"


class KeyIn(BaseModel):
    token: str = Field(min_length=10, max_length=64)


_lost_failures: list[float] = []  # timestamps of failed lookups (all guests), against guessing


def _heard(body: LostIn, listener) -> tuple[list[str], list[dict]]:
    """What the guest typed, or said: a plain transcript plus one hinted for this step."""
    if not body.audio:
        return [t for t in [body.text or ""] if t.strip()], []
    wav_b64(body.audio)
    (plain, t1), (hinted, t2) = agents.parallel(
        (lambda a, lang: agents.transcribe(a, lang, short=True), body.audio, body.lang), (listener, body.audio, body.lang)
    )
    return [t for t in (plain, hinted) if t.strip()], [t1.json(), t2.json()]


def _not_heard(trace: list[dict]) -> str:
    """Nothing usable heard: "unavailable" if Apertus failed on every pass (a technical error), else "not_heard"."""
    if trace and all(t["result"] == agents.UNAVAILABLE for t in trace):
        return "unavailable"
    return "not_heard"


def _too_many() -> bool:
    now = time.monotonic()
    _lost_failures[:] = [t for t in _lost_failures if now - t < 60]
    return len(_lost_failures) >= 8  # someone is guessing: stop for a minute


@app.post("/api/lost/identify")
def lost_identify(body: LostIn):
    """Lost card, step 1: the room number (said or typed). Then the face with liveness, compared only
    with the checked-in guests of that room; the matching face picks the guest (verify_frame). No
    booking question here: the person is identified by face and voice. A face check starts whatever
    the room, so the reply never tells whether a room is occupied.
    A guest who does not remember the room ("I don't know"): the face is compared with every
    checked-in guest instead (open search, stricter pick). A room number said as well wins."""
    if _too_many():
        return {"next": None, "reason": "too_many"}
    texts, trace = _heard(body, agents.transcribe_room)
    if not texts:
        return {"next": None, "reason": _not_heard(trace), "text": "", "trace": trace}
    rooms = {r for t in texts for r in checkin.room_candidates(t)}
    if not rooms and any(checkin.forgot_room(t) for t in texts):
        candidates = [g.card.user_id for g in guests.all() if g.enrolled]
        session = sessions.add(VerifySession("", "", candidates=candidates, open_search=True))
        trace.append({"agent": "code: room number", "result": "not remembered: face check, all guests", "ms": 0, "fallback": False})
        return {"next": "verify", "session": session.id, "open_search": True, "text": texts[-1], "trace": trace}
    if not rooms:
        return {"next": None, "reason": "no_room", "text": texts[-1], "trace": trace}
    candidates = [g.card.user_id for r in sorted(rooms) for g in guests.in_room(r) if g.enrolled]
    session = sessions.add(VerifySession("", "", candidates=candidates))
    trace.append({"agent": "code: room number", "result": "face check", "ms": 0, "fallback": False})
    return {"next": "verify", "session": session.id, "open_search": False, "text": texts[-1], "trace": trace}


@app.post("/api/verify/{session_id}/question")
def verify_question(session_id: str, body: LangIn):
    """After the face: one booking question. Type B always (cannot speak, so no voice check), and
    on a lost card any guest without a voice template. Code picks it from this guest's booking."""
    session = verify_session(session_id)
    if not session.question_needed or session.status().get("state") != "accepted":
        raise HTTPException(409, "No question for this check.")
    guest = guests.get(session.user_id)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    if not session.question:
        picked = checkin.pick(guest.booking, 1)
        if not picked:
            return {"question": None}  # nothing in the booking to ask about: reception
        session.question = picked[0]
    return {"question": {"id": session.question, "text": checkin.QUESTIONS[session.question][body.lang]}}


@app.post("/api/verify/{session_id}/answer")
def verify_answer(session_id: str, body: LostIn):
    """The answer (typed by type B, or said) must fit this guest's booking. One try: a wrong answer
    fails the check. Nothing heard keeps the question open."""
    session = verify_session(session_id)
    if not session.question or session.question_answered:
        raise HTTPException(409, "Ask for the question first (/question).")
    guest = guests.get(session.user_id)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    texts, trace = _heard(body, agents.transcribe_booking)
    if not texts:
        return {"ok": False, "reason": _not_heard(trace), "trace": trace}
    session.question_answered = True
    session.question_ok = any(checkin.answer_matches(session.question, t, guest.booking) for t in texts)
    trace.append({"agent": "code: answer vs booking", "result": "fits" if session.question_ok else "does not fit", "ms": 0, "fallback": False})
    if not session.question_ok:
        count_failure(session)
    return {"ok": session.question_ok, "reason": None if session.question_ok else "wrong", "trace": trace}


@app.post("/api/keys/spare")
def spare_key(body: KeyIn):
    """A single-use spare key for a verified guest (mock: the real robot's key dispenser would
    write it). Recorded with the guest; the room comes from the record, never from the client."""
    grant = grants.get(body.token)
    # A card-only token (questions) never reactivates a card: face and voice are needed for that.
    guest = guests.add_spare_key(grant["user"]) if grant and grant["level"] == "verified" else None
    if not guest:
        raise HTTPException(401, "Not verified, or the check expired.")
    return {"issued": True, "room": guest.card.room, "single_use": True, "spare_keys": guest.spare_keys}


# ---------- lab: raw face template and Apertus frame description ----------


@app.post("/api/face/embed")
def embed(body: ImageIn):
    s = scan(body.image)
    if not s.found:
        return {"face": False, "faces": 0, "ms": s.ms}
    return {"face": True, "faces": s.faces, "score": s.score, "box": s.box, "yaw": s.yaw, "feature": [round(float(v), 6) for v in s.feature], "ms": s.ms}


@app.post("/api/describe")
def describe(body: DescribeIn):
    try:
        return apertus.describe(body.image, body.prompt, body.model)
    except apertus.ApertusError as e:
        raise HTTPException(e.status, str(e)) from e
