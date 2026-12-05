"""Room information per room (mock of the hotel's property system).

Two kinds of field, kept apart on purpose:
- Wi-Fi (`wifi_ssid`, `wifi_password`): shown on the robot's screen after a valid room card
  (POST /api/wifi). Never spoken and never given to an Apertus agent.
- `details` (floor, view, how things in the room work): given to the stay agent only, after code
  verified the guest (card, face, voice), and only for that guest's own room.

Seeded from data/rooms.json. The "_default" entry applies to every room; a room's own entry
overrides it field by field ("_" cannot be part of a room number, so it never clashes with one).
With MongoDB the seed fills the `room_info` collection (database/rooms.py); without it, it is read
into memory here.
"""

import json
from pathlib import Path

from . import config

SEED = Path(__file__).parent / "data" / "rooms.json"
DEFAULT = "_default"


def load_seed() -> dict[str, dict]:
    return json.loads(SEED.read_text())


def merged(default: dict | None, own: dict | None) -> dict:
    """A room's entry on top of the defaults; `details` are merged per label."""
    default, own = default or {}, own or {}
    return {**default, **own, "details": {**default.get("details", {}), **own.get("details", {})}}


def wifi(info: dict) -> tuple[str, str]:
    """Network and password for the screen. Rooms without their own fall back to WIFI_SSID / WIFI_PASSWORD."""
    return info.get("wifi_ssid") or config.WIFI_SSID, info.get("wifi_password") or config.WIFI_PASSWORD


def facts(info: dict) -> str:
    """The room's details as plain lines for the stay agent. Only `details` is read, so the Wi-Fi
    fields cannot reach Apertus."""
    return "\n".join(f"- {label}: {text}" for label, text in info.get("details", {}).items())


class RoomStore:
    """Room information in memory, from the seed file. Same methods as database.MongoRoomStore."""

    def __init__(self, seed: dict[str, dict] | None = None):
        self._rooms = load_seed() if seed is None else seed

    def get(self, room: str) -> dict:
        return merged(self._rooms.get(DEFAULT), self._rooms.get(room))
