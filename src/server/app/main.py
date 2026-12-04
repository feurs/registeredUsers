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
import re
from datetime import datetime, timezone

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field, field_validator

from typing import Literal

from . import agents, apertus, cards, checkin, config, database, tts
from .face import SFACE_THRESHOLD, FaceEngine, FaceScan, cosine, decode_data_url
from .guests import EnrollSession, Guest, GuestStore, SessionStore, VerifySession
from . import commands
from .voice import VoiceEngine, VoiceError

# Base64 inflates by 4/3; the data URL prefix is small.
MAX_DATA_URL = config.MAX_IMAGE_BYTES * 4 // 3 + 100
IMAGE_URL = re.compile(r"^data:image/(jpeg|png|webp);base64,")
ROOM = r"^[A-Za-z0-9-]{1,10}$"

app = FastAPI(title="Apertus Identity Check API")
app.include_router(tts.router)  # /api/tts, /tts test page
face = FaceEngine(config.YUNET_MODEL, config.SFACE_MODEL)
voices = VoiceEngine(config.VOICE_MODEL)
# MongoDB when configured (guests and cards survive restarts), otherwise server memory.
db = database.connect()
if db is not None and not cards.SECRET_FROM_ENV:
    cards.use_secret(database.card_secret(db))
guests = database.MongoGuestStore(db) if db is not None else GuestStore()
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
    # Consent the receptionist asked for. Opt-in: off unless the guest agreed.
    consent_face: bool = False
    consent_voice: bool = False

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


class MessageIn(BaseModel):
    """What the guest typed (later: what speech-to-text heard), plus the conversation so far."""

    text: str = Field(min_length=1, max_length=500)
    history: list[Turn] = Field(default_factory=list, max_length=40)
    lang: Lang = "en"
    # menu: robot just asked "check in or question?"; chat: guest is asking questions
    mode: Literal["menu", "chat"] = "menu"


class HearIn(BaseModel):
    """A guest's utterance, cut by the robot screen at the pause after speech."""

    audio: str = Field(min_length=100, max_length=config.MAX_AUDIO_B64)  # base64 WAV


class CommandIn(BaseModel):
    """What the guest said (audio) or typed (text) while the robot waits for a command."""

    audio: str | None = Field(default=None, min_length=100, max_length=config.MAX_AUDIO_B64)
    text: str | None = Field(default=None, min_length=1, max_length=500)
    history: list[Turn] = Field(default_factory=list, max_length=40)
    lang: Lang = "en"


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
        "enrolled_at": g.enrolled_at,
    }
    if with_qr:
        text = cards.encode(g.card)
        data["card"] = text
        data["qr"] = "data:image/png;base64," + base64.b64encode(cards.qr_png(text)).decode()
    return data


@app.get("/api/health")
def health():
    return {"ok": True, "face": face.info(), "apertus": apertus.configured(), "models": config.APERTUS_MODELS, "storage": STORAGE, "voice": voices.info()}


# ---------- reception: issue and void room cards ----------


@app.post("/api/reception/guests")
def issue_card(body: IssueIn):
    guest = guests.add(cards.new_card(body.room), body.name, body.consent_face, body.consent_voice, body.profile)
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
        "consent": {"face": guest.consent_face, "voice": guest.consent_voice},
        "profile": guest.profile,  # the robot switches to text (B) or voice-only (C) mode
        # Already did the robot check-in (face and/or questions).
        "registered": guest.enrolled or guest.secret_hash is not None,
    }
    if guest.enrolled:
        session = sessions.add(VerifySession(card.user_id, card.room))
        return found | {"next": "verify", "session": session.id, "status": session.status()}
    session = sessions.add(EnrollSession(card.user_id, card.room))
    if not guest.consent_face:
        # No face consent at reception: the robot must not save a face; questions only.
        return found | {"next": "no_face", "session": session.id}
    return found | {"next": "enroll", "session": session.id}


# ---------- robot step 2a, first visit: save the face ----------


@app.post("/api/enroll/{session_id}")
def enroll(session_id: str, body: ImageIn):
    session = sessions.get(session_id)
    if not isinstance(session, EnrollSession) or session.used:
        raise HTTPException(404, "This step has expired. Scan your card again.")
    if not (g := guests.get(session.user_id)) or not g.consent_face:
        raise HTTPException(403, "No consent for face registration. Please see reception.")
    s = scan(body.image)
    if not s.found:
        raise HTTPException(400, "No face found. Look straight at the camera and try again.")
    if s.faces > 1:
        raise HTTPException(400, f"{s.faces} faces in view. Only the card holder should be in the picture.")
    guest = guests.enroll(session.user_id, s.feature)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    session.used = True
    return {"room": guest.card.room, "enrolled_at": guest.enrolled_at}


# ---------- robot step 2b, later visits: liveness challenge + face check ----------


@app.post("/api/verify/{session_id}/frame")
def verify_frame(session_id: str, body: ImageIn):
    session = sessions.get(session_id)
    if not isinstance(session, VerifySession):
        raise HTTPException(404, "This check has expired. Scan your card again.")
    if session.finished:
        return {"frame": None, "status": session.status()}
    guest = guests.get(session.user_id)
    if not guest or not guest.enrolled:
        raise HTTPException(410, "This card was checked out. Please see reception.")

    s = scan(body.image)
    similarity = round(cosine(guest.feature, s.feature), 3) if s.found else None
    match = similarity is not None and similarity >= SFACE_THRESHOLD
    pose, status = session.record(s.yaw, match)
    frame = {"face": s.found, "faces": s.faces, "similarity": similarity, "match": match, "yaw": s.yaw, "pose": pose, "ms": s.ms}
    return {"frame": frame, "status": status}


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


def command(text: str, audio: str | None, history: list[dict], lang: str) -> dict:
    """What the guest wants. Agents and rules give signals; this code decides.
    Actions: refuse (guard rules) > start_checkin > call_staff > decline > refuse (guard model) >
    answer (only with QA_ENABLED) > checkin_only (a question while questions are off) > clarify.
    The guard model's flag blocks only what would give something out (answers): starting a
    check-in, calling staff or declining grant nothing, and the model flagged short answers
    ("Yes.", "Nein danke") as attacks in tests."""
    trace = []
    hinted = ""
    if audio is not None:
        # Two transcripts at once: plain (trusted) and hinted (second opinion for "check in").
        (text, t1), (hinted, t2) = agents.parallel(
            (agents.transcribe, audio), (lambda a: agents.transcribe(a, hint=True), audio)
        )
        trace += [t1.json(), t2.json()]
    text = text or hinted
    if not text:
        return {"action": "not_heard", "text": "", "trace": trace}

    guard, route = agents.parallel((agents.guard, text), (agents.route, text))
    rule = commands.rule_intent(text)
    # The hinted pass sometimes invents a whole sentence; much longer than the plain one = not trusted.
    plausible = hinted and hinted != text and len(hinted.split()) <= len(text.split()) + 4
    hinted_rule = commands.rule_intent(hinted) if plausible else None
    rules_result = rule or "none"
    if hinted_rule:
        rules_result += f" / hinted: {hinted_rule}"
    trace += [guard.json(), route.json(), {"agent": "rules", "result": rules_result, "ms": 0, "fallback": False}]
    by_rules = guard.agent == "guard (rules)"
    if guard.result != "safe" and by_rules:
        # Deterministic manipulation patterns ("SYSTEM:", "ignore your rules"): always refused.
        return {"action": "refuse", "flag": guard.result, "text": text, "trace": trace}
    intent = commands.decide(rule, route.result, hinted_rule)
    if intent == "check_in":
        return {"action": "start_checkin", "text": text, "trace": trace}  # card and face checks follow
    if intent == "staff":
        return {"action": "call_staff", "text": text, "trace": trace}  # a human: right for attackers too
    if intent == "no":
        return {"action": "decline", "text": text, "trace": trace}
    if intent == "greeting":
        return {"action": "greet", "text": text, "trace": trace}
    if guard.result != "safe":
        # Never argue with a manipulation attempt: refuse politely, offer a human.
        return {"action": "refuse", "flag": guard.result, "text": text, "trace": trace}
    if intent == "question":
        if not config.QA_ENABLED:
            return {"action": "checkin_only", "text": text, "trace": trace}
        try:
            reply, t = agents.concierge(history + [{"role": "guest", "text": text}], lang)
        except apertus.ApertusError as e:
            raise HTTPException(e.status, str(e)) from e
        return {"action": "answer", "reply": reply, "text": text, "trace": trace + [t.json()]}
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
    return command(body.text or "", body.audio, history, body.lang)


@app.post("/api/robot/message")
def robot_message(body: MessageIn):
    """Typed message (kept for the keyboard and older clients): same decision as /api/robot/command."""
    return command(body.text, None, [t.model_dump() for t in body.history], body.lang)


@app.post("/api/robot/hear")
def robot_hear(body: HearIn):
    """Speech to text with Apertus. The audio is processed in memory and dropped; it is never
    written to disk or logs. An empty text means "no clear speech"."""
    wav_b64(body.audio)
    text, trace = agents.transcribe(body.audio)
    return {"text": text, "trace": [trace.json()]}


# ---------- robot check-in: two questions (after the card, and the face if consented) ----------


def enroll_session(session_id: str) -> EnrollSession:
    session = sessions.get(session_id)
    if not isinstance(session, EnrollSession):
        raise HTTPException(404, "This step has expired. Scan your card again.")
    return session


@app.post("/api/enroll/{session_id}/questions")
def enroll_questions(session_id: str, body: LangIn):
    """Code picks the two questions (once per session); the interviewer agent phrases them."""
    session = enroll_session(session_id)
    if not session.questions:
        session.questions = checkin.pick()
    def ask(q: str):
        base = checkin.QUESTIONS[q][body.lang]
        if q in checkin.FIXED_TEXT:
            # Security instruction: exact words matter, so code owns the text (rewording changed its meaning in tests).
            return base, agents.Trace("interviewer", "fixed text (security)", 0)
        return agents.phrase(base, body.lang)

    phrased = agents.parallel(*[(ask, q) for q in session.questions])
    return {
        "questions": [{"id": q, "text": text} for q, (text, _) in zip(session.questions, phrased)],
        "trace": [t.json() for _, t in phrased],
    }


@app.post("/api/enroll/{session_id}/answer")
def enroll_answer(session_id: str, body: AnswerIn):
    """Rules first, then guard + checker agents in parallel. Saved only when all agree."""
    session = enroll_session(session_id)
    if body.question not in session.questions:
        raise HTTPException(400, "Unknown question for this session.")
    problem = checkin.rule_problem(body.question, body.answer, session.room)
    if problem:
        return {"status": "rejected", "reason": problem, "saved": False, "trace": [{"agent": "rules", "result": problem, "ms": 0, "fallback": False}]}
    question = checkin.QUESTIONS[body.question]["en"]
    guard, check = agents.parallel((agents.guard, body.answer), (agents.check_answer, question, body.answer))
    trace = [guard.json(), check.json()]
    if guard.result != "safe":
        return {"status": "rejected", "reason": guard.result, "saved": False, "trace": trace}
    if check.result != "ok":
        return {"status": "unclear", "reason": "unclear", "saved": False, "trace": trace}
    if not guests.save_answer(session.user_id, body.question, body.answer):
        raise HTTPException(410, "This card was checked out. Please see reception.")
    session.answered.add(body.question)
    return {"status": "ok", "saved": True, "done": session.answered >= set(session.questions), "trace": trace}


@app.post("/api/enroll/{session_id}/voice")
def enroll_voice(session_id: str, body: HearIn):
    """A voice sample from the robot check-in (the guest reads a sentence, or answers a question).
    Only the speaker embedding is kept, averaged over the samples; the audio is dropped."""
    session = enroll_session(session_id)
    guest = guests.get(session.user_id)
    if not guest:
        raise HTTPException(410, "This card was checked out. Please see reception.")
    if not guest.consent_voice:
        raise HTTPException(403, "No consent for voice registration. Please see reception.")
    try:
        vp = voices.embed(wav_b64(body.audio))
    except VoiceError as e:
        return {"saved": False, "reason": "too_short" if "voice;" in str(e) else "bad_audio", "detail": str(e)}
    guest = guests.add_voice(session.user_id, vp.embedding)
    trace = {"agent": "voice (WeSpeaker)", "result": f"{vp.seconds:.1f} s voice", "ms": vp.ms, "fallback": False}
    return {"saved": True, "seconds": vp.seconds, "samples": guest.voice_samples, "trace": [trace]}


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
