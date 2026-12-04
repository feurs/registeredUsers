"""Backend API for the robot verifier panel.

    cd src/server
    uv sync
    uv run uvicorn app.main:app --port 5181 --reload

The React client (src/client) proxies /api/* here in development.
"""

import re

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field, field_validator

from . import apertus, config
from .face import SFACE_THRESHOLD, FaceEngine, FaceScan, cosine, decode_data_url
from .guests import GuestStore, SessionStore

# Base64 inflates by 4/3; the data URL prefix is small.
MAX_DATA_URL = config.MAX_IMAGE_BYTES * 4 // 3 + 100
IMAGE_URL = re.compile(r"^data:image/(jpeg|png|webp);base64,")
ROOM = r"^[A-Za-z0-9-]{1,10}$"

app = FastAPI(title="Apertus Identity Check API")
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


class CheckInIn(ImageIn, RoomIn):
    pass


class DescribeIn(ImageIn):
    prompt: str | None = Field(default=None, max_length=2000)
    model: str = config.APERTUS_MODELS[0]


# Plain `def` endpoints run in FastAPI's thread pool, so OpenCV and the gateway call don't block the server.


def scan(image: str) -> FaceScan:
    try:
        return face.scan(decode_data_url(image))
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.get("/api/health")
def health():
    return {"ok": True, "face": face.info(), "apertus": apertus.configured(), "models": config.APERTUS_MODELS}


# ---------- check-in: store a face template for a room (memory only) ----------


@app.post("/api/check-in")
def check_in(body: CheckInIn):
    s = scan(body.image)
    if not s.found:
        raise HTTPException(400, "No face found. Look straight at the camera and try again.")
    if s.faces > 1:
        raise HTTPException(400, f"{s.faces} faces in view. Only the guest checking in should be in the picture.")
    guest = guests.check_in(body.room, s.feature)
    return {"room": guest.room, "checked_in_at": guest.checked_in_at, "detection_score": s.score}


@app.get("/api/guests")
def list_guests():
    return [{"room": g.room, "checked_in_at": g.checked_in_at} for g in guests.all()]


@app.delete("/api/guests/{room}")
def check_out(room: str):
    if not guests.check_out(room.upper()):
        raise HTTPException(404, f"No guest in room {room}")
    return {"room": room.upper(), "checked_out": True}


# ---------- verify: compare live frames with the room's template ----------


@app.post("/api/verify")
def start_verify(body: RoomIn):
    if not guests.get(body.room):
        raise HTTPException(404, f"No guest is checked in to room {body.room}.")
    session = sessions.start(body.room)
    return {"session": session.id, "room": session.room, "status": session.status()}


@app.post("/api/verify/{session_id}/frame")
def verify_frame(session_id: str, body: ImageIn):
    session = sessions.get(session_id)
    if not session:
        raise HTTPException(404, "Verification session not found or expired. Start again.")
    if session.finished:
        return {"frame": None, "status": session.status()}
    guest = guests.get(session.room)
    if not guest:
        raise HTTPException(410, f"Room {session.room} was checked out.")

    s = scan(body.image)
    similarity = round(cosine(guest.feature, s.feature), 3) if s.found else None
    match = similarity is not None and similarity >= SFACE_THRESHOLD
    frame = {"face": s.found, "faces": s.faces, "similarity": similarity, "match": match, "ms": s.ms}
    return {"frame": frame, "status": session.record(match)}


# ---------- lab: raw face template and Apertus frame description ----------


@app.post("/api/face/embed")
def embed(body: ImageIn):
    s = scan(body.image)
    if not s.found:
        return {"face": False, "faces": 0, "ms": s.ms}
    return {"face": True, "faces": s.faces, "score": s.score, "box": s.box, "feature": [round(float(v), 6) for v in s.feature], "ms": s.ms}


@app.post("/api/describe")
def describe(body: DescribeIn):
    try:
        return apertus.describe(body.image, body.prompt, body.model)
    except apertus.ApertusError as e:
        raise HTTPException(e.status, str(e)) from e
