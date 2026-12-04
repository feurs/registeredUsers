"""Guests in MongoDB, with the same methods as guests.GuestStore so main.py works with either.

One document per guest:

    {
      _id:        "g_3fa9c2d1",                 # user_id, also inside the QR
      name:       "Anna Keller",                # not in the QR: anyone can read a QR
      room:       "214",
      issued_at:  1764851400,                   # unix seconds, part of the signed card
      card:       "RV1;uid=…;room=214;iat=…;sig=…",  # the QR text; the PNG is redrawn from it
      consent:    {face: true, voice: false},
      face:       {feature: <512 bytes: 128 x float32>, enrolled_at: "…"},  # after the robot, with consent
      secret:     {hash: <32 bytes>, salt: <16 bytes>},  # secret word, hashed (checkin.py)
      answers:    {travel_from: "zurich"},      # open answer, normalised
      created_at: <date>,
    }

No photo is stored. The robot keeps only the SFace template from the enrolment frame,
which is all the face check needs. Checkout deletes the whole document.
"""

from datetime import datetime, timezone

import numpy as np
from bson.binary import Binary
from pymongo import ASCENDING, ReturnDocument
from pymongo.database import Database

from .. import cards, checkin
from ..cards import Card
from ..guests import Guest


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _guest(doc: dict | None) -> Guest | None:
    if doc is None:
        return None
    face = doc.get("face") or {}
    secret = doc.get("secret") or {}
    consent = doc.get("consent") or {}
    feature = face.get("feature")
    return Guest(
        card=Card(user_id=doc["_id"], room=doc["room"], issued_at=doc["issued_at"]),
        name=doc.get("name", ""),
        consent_face=consent.get("face", False),
        consent_voice=consent.get("voice", False),
        feature=np.frombuffer(feature, dtype=np.float32).copy() if feature else None,
        enrolled_at=face.get("enrolled_at"),
        secret_hash=bytes(secret["hash"]) if secret.get("hash") else None,
        secret_salt=bytes(secret["salt"]) if secret.get("salt") else None,
        answers=doc.get("answers") or {},
    )


class MongoGuestStore:
    """Guests by user id. Only cards in this collection are accepted, so checkout voids a card."""

    def __init__(self, db: Database):
        self._col = db.guests
        self._col.create_index([("room", ASCENDING), ("issued_at", ASCENDING)])

    def add(self, card: Card, name: str = "", consent_face: bool = False, consent_voice: bool = False) -> Guest:
        doc = {
            "_id": card.user_id,
            "name": name,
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

    def save_answer(self, user_id: str, question_id: str, answer: str) -> Guest | None:
        if question_id == "secret_word":
            salt = checkin.new_salt()
            secret = {"hash": Binary(checkin.hash_secret(answer, salt)), "salt": Binary(salt)}
            return self._update(user_id, {"secret": secret})
        return self._update(user_id, {f"answers.{question_id}": checkin.normalise(answer)})

    def remove(self, user_id: str) -> bool:
        return self._col.delete_one({"_id": user_id}).deleted_count == 1
