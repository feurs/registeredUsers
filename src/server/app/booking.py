"""Mock booking per guest (the real robot would ask the hotel's booking API).

Made at reception / on the test page. After the robot checked the guest's room card, the stay
agent answers questions from this booking, and only this one. Phone and country are never given
to it: they are the security questions (checkin.ASKED).
"""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Zurich")
ROOM_TYPES = ("Single room", "Double room, river view", "Junior suite")
CHECKOUT_TIME = "11:00"


def make(
    nights: int = 2,
    room_type: str | None = None,
    breakfast: bool = True,
    today: date | None = None,
    phone: str = "",
    country: str = "",
    guests: int = 1,
) -> dict:
    """The phone, country and number of guests are what the robot asks about (checkin.py)."""
    start = today or datetime.now(TZ).date()
    return {
        "phone": phone.strip(),
        "country": country.strip(),
        "guests": guests,
        "check_in": start.isoformat(),
        "nights": nights,
        "check_out": (start + timedelta(days=nights)).isoformat(),
        "checkout_time": CHECKOUT_TIME,
        "room_type": room_type if room_type in ROOM_TYPES else ROOM_TYPES[1],
        "breakfast": breakfast,
    }


def facts(room: str, b: dict) -> str:
    """The guest's own stay, as plain lines for the stay agent (no name: not needed to answer)."""
    if not b:
        return f"- Room: {room}\n- No booking details on file."
    out = date.fromisoformat(b["check_out"])
    return "\n".join(
        [
            f"- Room: {room} ({b['room_type']})",
            f"- Checked in: {b['check_in']}, {b['nights']} night(s)",
            f"- Check-out: {out.strftime('%A %d %B %Y')} by {b['checkout_time']}",
            f"- Guests in the booking: {b.get('guests', 1)}",
            f"- Breakfast: {'included' if b['breakfast'] else 'not included (CHF 28 per person, ask reception)'}",
            f"- Today is {datetime.now(TZ).strftime('%A %d %B %Y, %H:%M')}",
        ]
    )
