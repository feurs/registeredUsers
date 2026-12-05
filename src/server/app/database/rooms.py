"""Room information in MongoDB, with the same methods as rooms.RoomStore so main.py works with either.

One document per room, plus "_default" for what every room shares (see rooms.py):

    {
      _id:           "214",                       # room number, or "_default"
      wifi_ssid:     "Rheinblick-Guest",          # optional, else WIFI_SSID
      wifi_password: "Rhein-Fluss-214",           # optional, else WIFI_PASSWORD; screen only, never Apertus
      details:       {Floor: "2nd floor, …", View: "river Rhine"},  # for the stay agent, after verification
    }

At startup the seed file adds rooms that are missing; rooms already in the collection are left as they
are, so edits in the database survive restarts. To reload a room from the seed, delete its document.
"""

from pymongo.database import Database

from .. import rooms


def _clean(doc: dict | None) -> dict | None:
    return {k: v for k, v in doc.items() if k != "_id"} if doc else None


class MongoRoomStore:
    def __init__(self, db: Database, seed: dict[str, dict]):
        self._col = db.room_info
        for room, info in seed.items():
            self._col.update_one({"_id": room}, {"$setOnInsert": info}, upsert=True)

    def get(self, room: str) -> dict:
        docs = {d["_id"]: d for d in self._col.find({"_id": {"$in": [rooms.DEFAULT, room]}})}
        return rooms.merged(_clean(docs.get(rooms.DEFAULT)), _clean(docs.get(room)))
