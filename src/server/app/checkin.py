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


# Read-aloud sentence for the voice check: fresh per check (about 3,000 combinations per
# language), so a recording made in the lobby does not fit. Plain words, easy to read and to hear.
_EN = {
    "adj": ["green", "quiet", "golden", "little", "silver", "happy", "sleepy", "bright"],
    "noun": ["cat", "boat", "lantern", "owl", "train", "tiger", "bicycle", "piano"],
    "verb": ["rests", "sings", "waits", "dances", "sleeps", "glows"],
    "place": ["bridge", "river", "garden", "tower", "harbour", "market"],
}
_DE = {
    "adj": ["grünen", "stillen", "goldenen", "kleinen", "silbernen", "fröhlichen", "müden", "hellen"],
    "noun": ["Katzen", "Boote", "Laternen", "Eulen", "Züge", "Tiger", "Fahrräder", "Klaviere"],
    "verb": ["warten", "singen", "tanzen", "schlafen", "leuchten", "ruhen"],
    "place": ["Fluss", "Turm", "Hafen", "Markt", "Brunnen", "Bahnhof"],
}


def read_phrase(lang: str) -> tuple[str, list[str]]:
    """A sentence to read aloud, and its four key words (what the transcript must contain)."""
    w = _DE if lang == "de" else _EN
    adj, noun, verb, place = (random.choice(w[k]) for k in ("adj", "noun", "verb", "place"))
    if lang == "de":
        text = f"Die {adj} {noun} {verb} am {place}."
    else:
        text = f"The {adj} {noun} {verb} near the {place}."
    return text, [normalise(x) for x in (adj, noun, verb, place)]


def phrase_matches(heard: str, key_words: list[str], need: int = 3) -> bool:
    """At least `need` of the key words heard (speech-to-text may slip on one, so close spellings count)."""
    import difflib

    said = normalise(heard).split()
    hits = sum(any(difflib.SequenceMatcher(None, k, w).ratio() >= 0.75 for w in said) for k in key_words)
    return hits >= need


_ONES = {
    "zero": 0, "oh": 0, "null": 0, "one": 1, "eins": 1, "ein": 1, "two": 2, "zwei": 2, "zwo": 2, "three": 3,
    "drei": 3, "four": 4, "vier": 4, "five": 5, "fuenf": 5, "six": 6, "sechs": 6, "seven": 7, "sieben": 7,
    "eight": 8, "acht": 8, "nine": 9, "neun": 9, "ten": 10, "zehn": 10, "eleven": 11, "elf": 11, "twelve": 12,
    "zwoelf": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
    "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80,
    "ninety": 90,
}


def room_candidates(text: str) -> set[str]:
    """Room numbers a guest may have said or typed: "214", "room 2-14", "two one four",
    "two hundred and fourteen". Matched against real rooms afterwards, so extra guesses are harmless."""
    t = normalise(text)
    out = set(re.findall(r"\b[a-z]?\d{1,4}[a-z]?\b", t))
    words = t.split()
    digits = "".join(str(_ONES[w]) for w in words if w in _ONES and _ONES[w] < 10)
    if digits:
        out.add(digits)
    total, current, seen = 0, 0, False
    for w in words + ["end"]:
        if w in _ONES:
            current += _ONES[w]
            seen = True
        elif w in ("hundred", "hundert") and seen:
            current = max(current, 1) * 100
        elif w in ("and", "und") and seen:
            continue
        elif seen:
            total += current
            out.add(str(total))
            total, current, seen = 0, 0, False
    return {r.upper() for r in out}


def name_matches(text: str, full_name: str) -> bool:
    """The surname (last word of the name, without notes in brackets) is in what the guest said."""
    import difflib

    name = re.sub(r"\(.*?\)", "", full_name).split()
    if not name:
        return False
    surname = normalise(name[-1])
    return any(difflib.SequenceMatcher(None, surname, w).ratio() >= 0.8 for w in normalise(text).split() if len(w) >= 3)
