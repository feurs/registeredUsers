"""Robot check-in and lost key: questions about the guest's own booking.

Code picks the questions and checks the answers against the booking (booking.py); no model
decides. The robot asks one at check-in (type B, or type A when the voice could not be
recorded; nothing is saved before it fits), and one after the room number when a key is lost. The answers are not stored: the booking already holds the facts.
Questions alone never open a door: face (and voice) still follow.
"""

import difflib
import hashlib
import hmac
import random
import re
import secrets
import unicodedata
from datetime import date, datetime
from zoneinfo import ZoneInfo

QUESTIONS = {
    "phone_last2": {
        "en": "What are the last two digits of your phone number?",
        "de": "Wie lauten die letzten zwei Ziffern Ihrer Telefonnummer?",
    },
    "country": {
        "en": "Which country did you travel from?",
        "de": "Aus welchem Land sind Sie angereist?",
    },
    "party_size": {
        "en": "How many people are in your booking?",
        "de": "Für wie viele Personen ist Ihre Buchung?",
    },
    "check_out": {
        "en": "On which day do you check out?",
        "de": "An welchem Tag reisen Sie ab?",
    },
}
MAX_ANSWER = 80
# The booking field each question is checked against.
FIELD = {"phone_last2": "phone", "country": "country", "party_size": "guests", "check_out": "check_out"}
# Asked as security questions. Not party_size and check_out: a room card alone now unlocks questions
# about the stay (/api/question/card), so a found card would give those answers away (5 Dec 2026).
ASKED = ("phone_last2", "country")


def available(booking: dict) -> list[str]:
    """Questions this booking can answer (older test guests may lack phone or country)."""
    out = []
    for q in ASKED:
        f = FIELD[q]
        v = booking.get(f)
        if q == "phone_last2":
            v = len(re.sub(r"\D", "", str(v or ""))) >= 2
        if v:
            out.append(q)
    return out


def pick(booking: dict, n: int = 2) -> list[str]:
    """`n` random questions about this booking, from ASKED."""
    qs = available(booking)
    return random.sample(qs, min(n, len(qs)))


def normalise(text: str) -> str:
    t = text.casefold().strip()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        t = t.replace(a, b)
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", t).strip()


# Old check-ins kept a secret word (hash only). Still read by the guest stores; no longer asked.
def hash_secret(answer: str, salt: bytes) -> bytes:
    return hashlib.sha256(salt + normalise(answer).encode()).digest()


def secret_matches(answer: str, salt: bytes, digest: bytes) -> bool:
    return hmac.compare_digest(hash_secret(answer, salt), digest)


def new_salt() -> bytes:
    return secrets.token_bytes(16)


# Words for the check-in sentence (short_phrase). Verification uses digits (digit_phrase).
_EN = {
    "adj": ["green", "quiet", "golden", "little", "silver", "happy", "sleepy", "bright"],
    "noun": ["cat", "boat", "lantern", "owl", "train", "tiger", "bicycle", "piano"],
    "verb": ["rests", "sings", "waits", "dances", "sleeps", "glows"],
    "place": ["bridge", "river", "garden", "tower", "harbour", "market"],
}
# German words that Apertus often misheard from Piper (5 Dec: Tiger, Eulen, hellen, singen) were replaced.
_DE = {
    "adj": ["grünen", "stillen", "goldenen", "kleinen", "silbernen", "fröhlichen", "müden", "roten"],
    "noun": ["Katzen", "Boote", "Laternen", "Pferde", "Züge", "Hunde", "Fahrräder", "Klaviere"],
    "verb": ["warten", "spielen", "tanzen", "schlafen", "leuchten", "ruhen"],
    "place": ["Fluss", "Turm", "Hafen", "Markt", "Brunnen", "Bahnhof"],
}


# Check-in sentences end with a common adverb (or a place in German): city names and German
# sentences without an article were often misheard (Piper, 5 Dec: EN 28/28 with the adverb,
# 7/12 with a city; DE 14/16 "am Hafen", 6/16 without the article).
_ADVERBS = {"en": ["tonight", "today", "again", "slowly", "softly", "outside"],
            "de": ["heute", "wieder", "langsam", "leise", "draussen", "abends"]}


def short_phrase(lang: str, max_words: int) -> tuple[str, list[str]]:
    """A check-in sentence of at most `max_words` words (6 or 5), and its four key words.
    EN, 5 words: "The golden owl sings tonight."  DE, 6: "Die goldenen Eulen singen am Hafen."
    DE, 5: "Die goldenen Eulen singen heute." """
    w = _DE if lang == "de" else _EN
    adj, noun, verb, place = (random.choice(w[k]) for k in ("adj", "noun", "verb", "place"))
    if lang == "de" and max_words >= 6:
        last, text = place, f"Die {adj} {noun} {verb} am {place}."
    else:
        last = random.choice(_ADVERBS["de" if lang == "de" else "en"])
        text = f"{'Die' if lang == 'de' else 'The'} {adj} {noun} {verb} {last}."
    return text, [normalise(x) for x in (adj, noun, verb, last)]


def _heard_word(key: str, said: list[str], joined: str) -> bool:
    """A close spelling of the key word, alone or inside a word the transcript joined
    ("kleinzuege" holds "zuege", "klaviertanzen" holds "tanzen")."""
    import difflib

    if any(difflib.SequenceMatcher(None, key, w).ratio() >= 0.75 for w in said):
        return True
    if len(key) < 5:  # short words fit inside too many others
        return False
    n = len(key)
    return any(
        difflib.SequenceMatcher(None, key, joined[i : i + m]).ratio() >= 0.85
        for m in (n - 1, n, n + 1)
        for i in range(max(0, len(joined) - m + 1))
    )


def phrase_hits(heard: str, key_words: list[str]) -> int:
    """How many of the key words were heard (speech-to-text may slip, so close spellings count)."""
    said = normalise(heard).split()
    joined = "".join(said)
    return sum(_heard_word(k, said, joined) for k in key_words)


def phrase_matches(heard: str, key_words: list[str], need: int = 3) -> bool:
    """At least `need` of the key words heard."""
    return phrase_hits(heard, key_words) >= need


_ONES = {
    "zero": 0, "oh": 0, "null": 0, "one": 1, "eins": 1, "ein": 1, "two": 2, "zwei": 2, "zwo": 2, "three": 3,
    "drei": 3, "four": 4, "vier": 4, "five": 5, "fuenf": 5, "six": 6, "sechs": 6, "seven": 7, "sieben": 7,
    "eight": 8, "acht": 8, "nine": 9, "neun": 9, "ten": 10, "zehn": 10, "eleven": 11, "elf": 11, "twelve": 12,
    "zwoelf": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
    "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80,
    "ninety": 90, "zwanzig": 20, "dreissig": 30, "vierzig": 40, "fuenfzig": 50, "sechzig": 60, "siebzig": 70,
    "achtzig": 80, "neunzig": 90,
}
_DE_COMPOUND = re.compile(r"\b([a-z]+?)und(zwanzig|dreissig|vierzig|fuenfzig|sechzig|siebzig|achtzig|neunzig)\b")


# ---------- digits for the voice check at verification ----------
# Real voices (5 Dec): the random read-aloud sentences were often misheard (0-1 of 4 key words heard),
# so the guest now says random digits. No 0 (zero / oh / null) and never the same digit twice in a row
# ("double seven"). 6 digits: about 330,000 combinations, so a recording made in the lobby does not fit.

# A single spoken digit as speech-to-text writes it: words (EN, DE, Swiss German after normalise)
# and the homophones it picks for a lone digit ("for", "to", "ate").
_SPOKEN_DIGITS = {
    **{w: str(n) for w, n in _ONES.items() if 0 < n < 10},
    "won": "1", "to": "2", "too": "2", "tree": "3", "for": "4", "fore": "4", "ate": "8",
    "eine": "1", "eis": "1", "zwoei": "2", "drue": "3", "foif": "5", "foeif": "5", "saechs": "6", "sibe": "7",
    "sibni": "7", "nuen": "9",
}


def digit_phrase(count: int) -> tuple[str, list[str]]:
    """Random digits to say aloud, shown spaced ("4 7 2 9 1 8") so they are read one by one."""
    digits = [secrets.choice("123456789")]
    while len(digits) < count:
        d = secrets.choice("123456789")
        if d != digits[-1]:
            digits.append(d)
    return " ".join(digits), digits


def spoken_digits(text: str) -> list[str]:
    """The single digits in a transcript, in order: "4 7 2", "472", "four seven two", "vier sieben zwei"."""
    out: list[str] = []
    for w in normalise(text).split():
        if w.isdigit():
            out.extend(w)
        elif w in _SPOKEN_DIGITS:
            out.append(_SPOKEN_DIGITS[w])
    return out


def digit_hits(heard: str, digits: list[str]) -> int:
    """How many of the digits were heard in the right order (longest common subsequence).
    A transcript with many more digits counts as none: reading out every digit must not fit."""
    said = spoken_digits(heard)
    if len(said) > len(digits) + 2:
        return 0
    row = [0] * (len(digits) + 1)
    for x in said:
        diag = 0
        for j, y in enumerate(digits):
            diag, row[j + 1] = row[j + 1], diag + 1 if x == y else max(row[j + 1], row[j])
    return row[-1]


def room_candidates(text: str) -> set[str]:
    """Room numbers a guest may have said or typed: "214", "room 2-14", "two one four",
    "two hundred and fourteen". Matched against real rooms afterwards, so extra guesses are harmless."""
    t = _DE_COMPOUND.sub(r"\2 \1", normalise(text))  # "sechsundsechzig" -> "sechzig sechs"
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


_FORGOT_ROOM = re.compile(
    r"\b(don t|dont|do not|can t|cant|cannot|couldn t) (remember|know|recall)\b|\bforg[eo]t|\bno idea\b"
    r"|\bnot sure\b|\bvergessen\b|\bweiss (es |ich )?nicht\b|\bweis (es |ich )?nicht\b|\bkeine ahnung\b"
    r"|\berinnere mich nicht\b|\bnicht (mehr )?sicher\b"
)


def forgot_room(text: str) -> bool:
    """The guest says they do not know their room number: "I don't remember", "ich weiss es nicht"."""
    return bool(_FORGOT_ROOM.search(normalise(text)))


def name_matches(text: str, full_name: str) -> bool:
    """The surname (last word of the name, without notes in brackets) is in what the guest said."""
    import difflib

    name = re.sub(r"\(.*?\)", "", full_name).split()
    if not name:
        return False
    surname = normalise(name[-1])
    return any(difflib.SequenceMatcher(None, surname, w).ratio() >= 0.8 for w in normalise(text).split() if len(w) >= 3)


# ---------- answers about the booking (code only) ----------

_COUNTRIES = {
    "ch": "switzerland schweiz suisse svizzera swiss",
    "de": "germany deutschland",
    "at": "austria oesterreich",
    "fr": "france frankreich",
    "it": "italy italien italia",
    "es": "spain spanien espana",
    "pt": "portugal",
    "gb": "united kingdom uk england great britain britain grossbritannien vereinigtes koenigreich scotland schottland wales",
    "ie": "ireland irland",
    "us": "united states usa us america amerika vereinigte staaten",
    "ca": "canada kanada",
    "nl": "netherlands niederlande holland",
    "be": "belgium belgien",
    "lu": "luxembourg luxemburg",
    "pl": "poland polen",
    "cz": "czech republic czechia tschechien",
    "sk": "slovakia slowakei",
    "hu": "hungary ungarn",
    "ua": "ukraine",
    "ro": "romania rumaenien",
    "gr": "greece griechenland",
    "tr": "turkey tuerkei turkiye",
    "se": "sweden schweden",
    "no": "norway norwegen",
    "dk": "denmark daenemark",
    "fi": "finland finnland",
    "cn": "china",
    "jp": "japan",
    "kr": "korea south korea suedkorea",
    "in": "india indien",
    "br": "brazil brasilien",
    "au": "australia australien",
    "il": "israel",
}
# Multi-word names stay one entry ("united states"); single names are matched as whole words.
_COUNTRY_NAMES = {
    name: code
    for code, names in _COUNTRIES.items()
    for name in re.findall(r"united kingdom|great britain|vereinigtes koenigreich|united states|vereinigte staaten|"
                           r"czech republic|south korea|[a-z]+", names)
}


def _countries(text: str) -> set[str]:
    t = f" {normalise(text)} "
    found = {code for name, code in _COUNTRY_NAMES.items() if f" {name} " in t}
    if not found:  # a small slip of speech-to-text ("Germani", "Schwiez")
        for w in t.split():
            close = difflib.get_close_matches(w, [n for n in _COUNTRY_NAMES if " " not in n and len(n) > 4], n=1, cutoff=0.82)
            if close:
                found.add(_COUNTRY_NAMES[close[0]])
    return found


def _numbers(text: str) -> set[int]:
    return {int(c) for c in room_candidates(text) if c.isdigit()}


_EN_ORD = ("first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth "
           "fifteenth sixteenth seventeenth eighteenth nineteenth twentieth").split()
_DE_NUM = ("ein zwei drei vier fuenf sechs sieben acht neun zehn elf zwoelf dreizehn vierzehn fuenfzehn sechzehn "
           "siebzehn achtzehn neunzehn zwanzig").split()
_EN_TENS = {20: "twenty", 30: "thirty"}


def _day_words() -> dict[str, int]:
    """Spoken days of the month, EN and DE ordinals and cardinals: "seventh", "twenty first", "siebten"."""
    out: dict[str, int] = {}
    for n in range(1, 32):
        if n <= 20:
            out[_EN_ORD[n - 1]] = n
        else:
            tens, one = divmod(n, 10)
            out[f"{_EN_TENS[tens * 10]} {_EN_ORD[one - 1]}" if one else "thirtieth"] = n
        base = _DE_NUM[n - 1] if n <= 20 else (
            ("dreissig" if n >= 30 else "zwanzig") if n % 10 == 0 else f"{_DE_NUM[n % 10 - 1]}und{'dreissig' if n > 30 else 'zwanzig'}"
        )
        stem = {1: "ers", 3: "drit", 7: "sieb", 8: "ach"}.get(n, base + ("s" if n >= 20 else ""))
        for end in ("te", "ten", "ter", "tes", "tem"):
            out[stem + end] = n
        out[base] = n
    out["eins"] = 1
    return out


_DAY_WORDS = _day_words()
_WEEKDAYS = {w: i for i, ws in enumerate(
    [("monday", "montag"), ("tuesday", "dienstag"), ("wednesday", "mittwoch"), ("thursday", "donnerstag"),
     ("friday", "freitag"), ("saturday", "samstag", "sonnabend"), ("sunday", "sonntag")]) for w in ws}
_MONTHS = {w: i + 1 for i, ws in enumerate(
    [("january", "januar", "jan"), ("february", "februar", "feb"), ("march", "maerz", "mar"), ("april", "apr"),
     ("may", "mai"), ("june", "juni", "jun"), ("july", "juli", "jul"), ("august", "aug"),
     ("september", "sep", "sept"), ("october", "oktober", "oct", "okt"), ("november", "nov"),
     ("december", "dezember", "dec", "dez")]) for w in ws}
_RELATIVE = {"today": 0, "heute": 0, "tomorrow": 1, "morgen": 1, "day after tomorrow": 2, "uebermorgen": 2}


def _date_matches(text: str, out: date, today: date | None = None) -> bool:
    t = f" {normalise(text)} "
    today = today or datetime.now(ZoneInfo("Europe/Zurich")).date()
    days = {int(d) for d in re.findall(r"\b(\d{1,2})(?:st|nd|rd|th)?\b", t) if 1 <= int(d) <= 31}
    days |= {n for w, n in _DAY_WORDS.items() if f" {w} " in t}
    months = {n for w, n in _MONTHS.items() if f" {w} " in t}
    weekdays = {n for w, n in _WEEKDAYS.items() if f" {w} " in t}
    relative = {n for w, n in sorted(_RELATIVE.items(), key=lambda x: -len(x[0])) if f" {w} " in t}
    if " day after tomorrow " in t:
        relative.discard(1)
    if months and out.month not in months:
        return False
    hits = [out.day in days, out.weekday() in weekdays, (out - today).days in relative]
    # Something said must fit, and nothing said may contradict it.
    wrong = (days and out.day not in days and not months) or (weekdays and out.weekday() not in weekdays)
    return any(hits) and not wrong


def _party_matches(text: str, n: int) -> bool:
    t = f" {normalise(text)} "
    said = _numbers(text)
    if re.search(r" (alone|allein|alleine|just me|only me|nur ich|myself|single) ", t):
        said.add(1)
    if re.search(r" (both of us|the two of us|we two|zu zweit|wir beide|couple|my (wife|husband|partner)) ", t):
        said.add(2)
    return n in said and len(said) <= 2


def _phone_matches(text: str, last2: str) -> bool:
    nums = {c for c in room_candidates(text) if c.isdigit()}
    if not nums or len(nums) > 3:  # a list of guesses does not count
        return False
    return any(c[-2:].zfill(2) == last2 for c in nums)


# Typed answers (type B): short forms count only when they are the whole answer, since in speech
# "do", "so" or "in" are ordinary words. Country codes are ISO 3166 (the keys of _COUNTRIES).
_TYPED_WEEKDAYS = {w: i for i, ws in enumerate(
    [("mon", "mo"), ("tue", "tues", "di"), ("wed", "mi"), ("thu", "thur", "thurs", "do"),
     ("fri", "fr"), ("sat", "sa"), ("sun", "so")]) for w in ws}
_TYPED_WEEKDAY_NAMES = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


def _typed_phone_matches(answer: str, phone_digits: str) -> bool:
    """The guest typed more than the last two digits (or with a space): it must be the end of the
    booked number. A leading 0 is the trunk prefix ("079 123 45 67" for "+41 79 123 45 67")."""
    typed = re.sub(r"\D", "", answer).lstrip("0")
    return len(typed) >= 2 and phone_digits.endswith(typed)


def answer_matches(question_id: str, answer: str, booking: dict) -> bool:
    """Does the answer fit this booking? Loose about how it is said, strict about the fact."""
    value = booking.get(FIELD.get(question_id, ""), "")
    whole = normalise(answer)
    if not value or not whole:
        return False
    if question_id == "phone_last2":
        digits = re.sub(r"\D", "", str(value))
        if re.fullmatch(r"[\d\s+()./-]+", answer.strip()) and _typed_phone_matches(answer, digits):
            return True
        return len(digits) >= 2 and _phone_matches(answer, digits[-2:])
    if question_id == "country":
        want = _countries(str(value)) or {normalise(str(value))}
        if whole in _COUNTRIES:  # "CH", "de"
            return whole in want
        return bool(want & _countries(answer)) or normalise(str(value)) == whole
    if question_id == "check_out" and whole in _TYPED_WEEKDAYS:  # "Mon", "Mo."
        answer = _TYPED_WEEKDAY_NAMES[_TYPED_WEEKDAYS[whole]]
    if question_id == "party_size":
        return _party_matches(answer, int(value))
    if question_id == "check_out":
        return _date_matches(answer, date.fromisoformat(str(value)))
    return False
