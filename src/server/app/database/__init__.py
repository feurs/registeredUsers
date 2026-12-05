"""MongoDB storage, used when MONGODB_CONNECTION_URL is set. Without it the server keeps
guests in memory (guests.GuestStore), as before.

Collections in MONGODB_DATABASE (default "apertus_identity"):

    guests     one document per checked-in guest, _id = user_id (see database/guests.py)
    room_info  one document per room, _id = room number, seeded from data/rooms.json (database/rooms.py)
    meta   {_id: "card_secret", value: <32 bytes>}: the card signing key, so cards
            printed before a restart still scan afterwards (CARD_SECRET overrides it)

Robot sessions (enrol, verify) stay in memory: they last seconds to minutes.
"""

import secrets

from pymongo import MongoClient
from pymongo.database import Database
from pymongo.errors import PyMongoError

from .. import config
from .guests import MongoGuestStore
from .rooms import MongoRoomStore

__all__ = ["MongoGuestStore", "MongoRoomStore", "card_secret", "connect"]


def connect() -> Database | None:
    """The database, or None when no URL is configured. Fails at startup if unreachable,
    rather than silently falling back to memory and losing guests."""
    if not config.MONGODB_URL:
        return None
    client = MongoClient(config.MONGODB_URL, serverSelectionTimeoutMS=5000, appname="apertus-identity-check")
    try:
        client.admin.command("ping")
    except PyMongoError as e:
        raise RuntimeError(
            f"MongoDB not reachable ({type(e).__name__}). Check MONGODB_CONNECTION_URL and, on Atlas, "
            "that this machine's IP is in the Network Access list."
        ) from e
    return client[config.MONGODB_DATABASE]


def card_secret(db: Database) -> bytes:
    """The stored card signing key, created on first use."""
    db.meta.update_one({"_id": "card_secret"}, {"$setOnInsert": {"value": secrets.token_bytes(32)}}, upsert=True)
    return bytes(db.meta.find_one({"_id": "card_secret"})["value"])
