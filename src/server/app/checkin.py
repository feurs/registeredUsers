"""Robot check-in: the two questions a guest answers when registering with the robot.

Code picks the questions; the interviewer agent only phrases them. The answers become a
knowledge factor for night verification, and later (with voice consent) the spoken answers
will also give the voice sample. Nothing here is written to disk.

- secret_word: stored only as a salted SHA-256 hash of a normalised form, checked exactly.
- the second answer: kept as normalised text in memory, because at night the verifier agent
  must match it loosely ("Zurich" = "Zürich, by train"). Deleted at checkout.
"""

import hashlib
import hmac
import random
import re
import secrets
import unicodedata

QUESTIONS = {
    "secret_word": {
        "en": "Please choose a secret word for your stay. If you ever need help at night, I will ask you for it.",
        "de": "Bitte wählen Sie ein geheimes Wort für Ihren Aufenthalt. Wenn Sie nachts Hilfe brauchen, frage ich Sie danach.",
    },
    "travel_from": {
        "en": "Which city did you travel from to Basel?",
        "de": "Aus welcher Stadt sind Sie nach Basel gereist?",
    },
    "favourite_dish": {
        "en": "What is your favourite dish?",
        "de": "Was ist Ihr Lieblingsgericht?",
    },
    "favourite_place": {
        "en": "What is a place you love to visit?",
        "de": "Welchen Ort besuchen Sie besonders gern?",
    },
}
# Asked word for word: Apertus phrasing once turned "your stay" into "my stay" in German.
FIXED_TEXT = {"secret_word"}
SECOND = ("travel_from", "favourite_dish", "favourite_place")
MAX_ANSWER = 80


def pick() -> list[str]:
    """The secret word, plus one random open question (an impostor cannot prepare for it)."""
    return ["secret_word", random.choice(SECOND)]


def normalise(text: str) -> str:
    t = text.casefold().strip()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        t = t.replace(a, b)
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", t).strip()


def rule_problem(question_id: str, answer: str, room: str) -> str | None:
    """Checks code can do without a model. Returns a reason code or None."""
    a = normalise(answer)
    if not a:
        return "empty"
    if question_id == "secret_word":
        if len(a.split()) > 4:
            return "too_long"
        if len(a.replace(" ", "")) < 3:
            return "too_short"
        if a.replace(" ", "") in {room.lower(), "password", "passwort", "secret", "geheim", "1234", "123456"}:
            return "too_easy"
    return None


def hash_secret(answer: str, salt: bytes) -> bytes:
    return hashlib.sha256(salt + normalise(answer).encode()).digest()


def secret_matches(answer: str, salt: bytes, digest: bytes) -> bool:
    return hmac.compare_digest(hash_secret(answer, salt), digest)


def new_salt() -> bytes:
    return secrets.token_bytes(16)
