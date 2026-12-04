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

from . import apertus, cards, config, tts
from .face import SFACE_THRESHOLD, FaceEngine, FaceScan, cosine, decode_data_url
from .guests import EnrollSession, Guest, GuestStore, SessionStore, VerifySession

# Base64 inflates by 4/3; the data URL prefix is small.
MAX_DATA_URL = config.MAX_IMAGE_BYTES * 4 // 3 + 100
IMAGE_URL = re.compile(r"^data:image/(jpeg|png|webp);base64,")
ROOM = r"^[A-Za-z0-9-]{1,10}$"

app = FastAPI(title="Apertus Identity Check API")
app.include_router(tts.router)  # /api/tts, /tts test page
face = FaceEngine(config.YUNET_MODEL, config.SFACE_MODEL)
guests = GuestStore()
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
        "room": g.card.room,
        "issued_at": iso(g.card.issued_at),
        "enrolled": g.enrolled,
        "enrolled_at": g.enrolled_at,
    }
    if with_qr:
        text = cards.encode(g.card)
        data["card"] = text
        data["qr"] = "data:image/png;base64," + base64.b64encode(cards.qr_png(text)).decode()
    return data


@app.get("/api/health")
def health():
    return {"ok": True, "face": face.info(), "apertus": apertus.configured(), "models": config.APERTUS_MODELS}


# ---------- reception: issue and void room cards ----------


@app.post("/api/reception/guests")
def issue_card(body: RoomIn):
    return guest_json(guests.add(cards.new_card(body.room)), with_qr=True)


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

    if guest.enrolled:
        session = sessions.add(VerifySession(card.user_id, card.room))
        return {"found": True, "valid": True, "room": card.room, "next": "verify", "session": session.id, "status": session.status()}
    session = sessions.add(EnrollSession(card.user_id))
    return {"found": True, "valid": True, "room": card.room, "next": "enroll", "session": session.id}


# ---------- robot step 2a, first visit: save the face ----------


@app.post("/api/enroll/{session_id}")
def enroll(session_id: str, body: ImageIn):
    session = sessions.get(session_id)
    if not isinstance(session, EnrollSession) or session.used:
        raise HTTPException(404, "This step has expired. Scan your card again.")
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
