"""Guests in MongoDB, with the same methods as guests.GuestStore so main.py works with either.

One document per guest:

    {
      _id:        "g_3fa9c2d1",                 # user_id, also inside the QR
      name:       "Anna Keller",                # not in the QR: anyone can read a QR
      profile:    "A",                          # A standard, B no hearing/speech, C no sight
      room:       "214",
      issued_at:  1764851400,                   # unix seconds, part of the signed card
      card:       "RV1;uid=…;room=214;iat=…;sig=…",  # the QR text; the PNG is redrawn from it
      consent:    {face: true, voice: false},
      face:       {feature: <512 bytes: 128 x float32>, enrolled_at: "…"},  # after the robot, with consent
      secret:     {hash: <32 bytes>, salt: <16 bytes>},  # secret word, hashed (checkin.py)
      answers:    {travel_from: "zurich"},      # open answer, normalised
      voice:      {feature: <1024 bytes: 256 x float32>, samples: 2, enrolled_at: "…"},  # with consent
      booking:    {check_in, nights, check_out, checkout_time, room_type, breakfast},  # mock (booking.py)
      created_at: <date>,
    }

No photo or recording is stored. The robot keeps only the SFace template from the enrolment
frame and the speaker embedding of the guest's voice, which is all the checks need. Checkout deletes the whole document.
"""

from datetime import datetime, timezone

import numpy as np
from bson.binary import Binary
from pymongo import ASCENDING, ReturnDocument
from pymongo.database import Database

from .. import cards, checkin
from ..cards import Card
from ..guests import Guest, merge_voice


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _guest(doc: dict | None) -> Guest | None:
    if doc is None:
        return None
    face = doc.get("face") or {}
    secret = doc.get("secret") or {}
    consent = doc.get("consent") or {}
    feature = face.get("feature")
    voice = doc.get("voice") or {}
    return Guest(
        card=Card(user_id=doc["_id"], room=doc["room"], issued_at=doc["issued_at"]),
        name=doc.get("name", ""),
        profile=doc.get("profile", "A"),
        consent_face=consent.get("face", False),
        consent_voice=consent.get("voice", False),
        feature=np.frombuffer(feature, dtype=np.float32).copy() if feature else None,
        enrolled_at=face.get("enrolled_at"),
        secret_hash=bytes(secret["hash"]) if secret.get("hash") else None,
        secret_salt=bytes(secret["salt"]) if secret.get("salt") else None,
        answers=doc.get("answers") or {},
        voice=np.frombuffer(voice["feature"], dtype=np.float32).copy() if voice.get("feature") else None,
        voice_samples=voice.get("samples", 0),
        voice_at=voice.get("enrolled_at"),
        booking=doc.get("booking") or {},
        spare_keys=doc.get("spare_keys", 0),
    )


class MongoGuestStore:
    """Guests by user id. Only cards in this collection are accepted, so checkout voids a card."""

    def __init__(self, db: Database):
        self._col = db.guests
        self._col.create_index([("room", ASCENDING), ("issued_at", ASCENDING)])

    def add(
        self,
        card: Card,
        name: str = "",
        consent_face: bool = False,
        consent_voice: bool = False,
        profile: str = "A",
        booking: dict | None = None,
    ) -> Guest:
        doc = {
            "booking": booking or {},
            "_id": card.user_id,
            "name": name,
            "profile": profile,
            "room": card.room,
            "issued_at": card.issued_at,
            "card": cards.encode(card),
            "consent": {"face": consent_face, "voice": consent_voice},
            "answers": {},
            "created_at": datetime.now(timezone.utc),
        }
        self._col.insert_one(doc)
        return _guest(doc)

    def get(self, user_id: str) -> Guest | None:
        return _guest(self._col.find_one({"_id": user_id}))

    def all(self) -> list[Guest]:
        return [_guest(d) for d in self._col.find().sort([("room", ASCENDING), ("issued_at", ASCENDING)])]

    def _update(self, user_id: str, fields: dict) -> Guest | None:
        doc = self._col.find_one_and_update({"_id": user_id}, {"$set": fields}, return_document=ReturnDocument.AFTER)
        return _guest(doc)

    def enroll(self, user_id: str, feature: np.ndarray) -> Guest | None:
        blob = Binary(np.asarray(feature, dtype=np.float32).tobytes())
        return self._update(user_id, {"face": {"feature": blob, "enrolled_at": _now()}})

    def add_voice(self, user_id: str, embedding: np.ndarray) -> Guest | None:
        guest = self.get(user_id)
        if not guest:
            return None
        merged = merge_voice(guest.voice, guest.voice_samples, embedding)
        voice = {"feature": Binary(merged.tobytes()), "samples": guest.voice_samples + 1, "enrolled_at": _now()}
        return self._update(user_id, {"voice": voice})

    def save_answer(self, user_id: str, question_id: str, answer: str) -> Guest | None:
        if question_id == "secret_word":
            salt = checkin.new_salt()
            secret = {"hash": Binary(checkin.hash_secret(answer, salt)), "salt": Binary(salt)}
            return self._update(user_id, {"secret": secret})
        return self._update(user_id, {f"answers.{question_id}": checkin.normalise(answer)})

    def in_room(self, room: str) -> list[Guest]:
        return [_guest(d) for d in self._col.find({"room": room})]

    def add_spare_key(self, user_id: str) -> Guest | None:
        doc = self._col.find_one_and_update(
            {"_id": user_id},
            {"$inc": {"spare_keys": 1}, "$set": {"spare_key_at": datetime.now(timezone.utc)}},
            return_document=ReturnDocument.AFTER,
        )
        return _guest(doc)

    def remove(self, user_id: str) -> bool:
        return self._col.delete_one({"_id": user_id}).deleted_count == 1
