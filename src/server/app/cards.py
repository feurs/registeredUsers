"""Signed room cards: the QR code reception hands to a guest.

The QR text is readable but cannot be edited or forged:

    RV1;uid=g_3fa9c2d1;room=214;iat=1764851400;sig=<HMAC-SHA256, 16 bytes, base64url>

Signing key: CARD_SECRET if set; otherwise the key stored in MongoDB (see app/database),
so cards keep working across restarts; without a database, a random key per server start
(cards stop working on restart, matching the in-memory guest list).
"""

import base64
import hashlib
import hmac
import os
import secrets
import time
from dataclasses import dataclass

import cv2
import numpy as np

from . import config  # noqa: F401  (loads .env.local, which may set CARD_SECRET)

PREFIX = "RV1"
SECRET_FROM_ENV = bool(os.environ.get("CARD_SECRET"))
_secret = os.environ.get("CARD_SECRET", "").encode() or secrets.token_bytes(32)


def use_secret(secret: bytes) -> None:
    """Sign and check cards with this key from now on (the one kept in the database)."""
    global _secret
    _secret = secret


class CardError(ValueError):
    pass


@dataclass(frozen=True)
class Card:
    user_id: str
    room: str
    issued_at: int  # unix seconds


def _sign(body: str) -> str:
    digest = hmac.new(_secret, body.encode(), hashlib.sha256).digest()[:16]
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def encode(card: Card) -> str:
    body = f"{PREFIX};uid={card.user_id};room={card.room};iat={card.issued_at}"
    return f"{body};sig={_sign(body)}"


def decode(text: str) -> Card:
    """Parse and check the signature. Raises CardError for anything that is not our card."""
    body, sep, sig = text.strip().rpartition(";sig=")
    if not sep or not body.startswith(PREFIX + ";"):
        raise CardError("This QR code is not a room card.")
    if not hmac.compare_digest(sig, _sign(body)):
        raise CardError("This card was not issued here, or has been changed.")
    try:
        fields = dict(part.split("=", 1) for part in body.split(";")[1:])
        return Card(user_id=fields["uid"], room=fields["room"], issued_at=int(fields["iat"]))
    except (KeyError, ValueError) as e:
        raise CardError("This card is damaged.") from e


def new_card(room: str) -> Card:
    return Card(user_id=f"g_{secrets.token_hex(4)}", room=room, issued_at=int(time.time()))


def qr_png(text: str, scale: int = 8, border: int = 4) -> bytes:
    """QR code as PNG with a white quiet zone of `border` modules."""
    modules = cv2.QRCodeEncoder.create().encode(text)
    img = cv2.resize(modules, None, fx=scale, fy=scale, interpolation=cv2.INTER_NEAREST)
    pad = border * scale
    img = cv2.copyMakeBorder(img, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=255)
    return cv2.imencode(".png", img)[1].tobytes()


_detectors = (cv2.QRCodeDetectorAruco(), cv2.QRCodeDetector())  # fast one first, classic as fallback


def read_qr(img: np.ndarray) -> str | None:
    for detector in _detectors:
        text, _, _ = detector.detectAndDecode(img)
        if text:
            return text
    return None
