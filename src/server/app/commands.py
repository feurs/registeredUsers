"""What the guest wants, decided by code from several independent signals.

Commands: check in (register with the robot), a question about the stay (answered only after
the guest is verified at the robot), call staff, no, greeting.

Signals: keyword rules here (deterministic, EN/DE) and the router agent, both on the same
transcript. Only explicit words count: speech-to-text slips ("chicken" for "check in") and a
bare "yes" are not taken as check-in any more, because similar words started the wrong flow
(team decision, 5 Dec). A bare "yes" / "ja" now means "I want something": the robot asks what.

Tried and dropped: an Apertus agent classifying the intent straight from the audio answered
"check_in" for every phrase, including "Nein danke" and "There is water on the floor".
"""

import re
import unicodedata

from .checkin import normalise


def _words(*phrases: str) -> re.Pattern:
    return re.compile(r"\b(" + "|".join(phrases) + r")\b")


LOST_KEY = re.compile(
    r"\b(lost|lose|cant find|can not find|cannot find|forgot|left)\b.{0,25}\b(key|card|keycard)s?\b|"
    r"\blocked (myself )?out\b|\b(key|card|keycard)s? (is|are) (gone|missing)\b|\b(key|card|schluessel|karte)\b.{0,25}\b(verloren|vergessen|weg)\b|"
    r"\b(verloren|vergessen)\b.{0,25}\b(schluessel|karte)\b|\bausgesperrt\b|\bno key\b|\bkein(en)? schluessel\b"
)

# "My card stopped working", "please reactivate my key": the card service (script section 2). Activation
# runs the robot check-in; a guest whose face is already saved gets the verification, then reactivation.
CARD_SERVICE = re.compile(
    r"\b(re ?)?activat\w*|\b(re ?)?aktivier\w*|"
    r"\b(key|card|keycard)s? (doesnt|does not|isnt|is not|wont|will not|stopped|has stopped|no longer) work\w*|"
    r"\b(karte|schluessel|zimmerkarte|keycard)\b.{0,15}\b(geht|funktioniert)\b.{0,10}\bnicht\b"
)

# Topics decided by code before any agent (script sections 10-14).
WIFI = re.compile(r"\b(wi ?fi|wlan|wireless|internet|hotspot)\b")
# "Can I ask you some questions?": the guest wants to ask, but has not asked yet.
ASK_ONLY = re.compile(
    r"\b(ask|asking)\b.{0,20}\bquestions?\b|\b(have|got) (a|some|a few|few|one|two|several) questions?\b|"
    r"\b(can|could|may) i ask\b|\bfragen? stellen\b|\b(habe|hab|haette) (eine|ein paar|einige) fragen?\b|"
    r"\b(darf|kann) ich (sie |dich )?(etwas |was )?fragen\b"
)
QUESTION_WORDS = re.compile(
    r"\b(when|what|where|how|which|who|why|is there|are there|wann|was|wo|wie|welche|welcher|wer|warum|gibt es)\b"
)
# About the guest's own booking: answered only after verification (card, face, voice).
PERSONAL = re.compile(
    r"\b(my|mein|meine|meinem|meinen|meiner)\b.{0,30}\b(room|booking|reservation|check ?out|stay|bill|invoice|"
    r"nights?|zimmer|buchung|reservierung|auschecken|abreise|aufenthalt|rechnung|naechte)\b|"
    r"\b(when|what time|wann|um wie viel uhr)\b.{0,15}\b(do|must|should|have to|muss|soll)\b.{0,8}\b(i|ich)\b"
    r".{0,15}\b(check ?out|leave|auschecken|abreisen)\b|\bwhich room am i\b|\bin welchem zimmer bin ich\b"
)


def topic(text: str) -> str | None:
    """wifi / ask / personal from keywords, or None (then the hotel agent looks at the question)."""
    t = normalise(unicodedata.normalize("NFC", text))
    if WIFI.search(t):
        return "wifi"
    if ASK_ONLY.search(t) and not QUESTION_WORDS.search(t):
        return "ask"
    if PERSONAL.search(t):
        return "personal"
    return None


RULES = {
    "greeting": re.compile(
        r"^(hello|hallo|hi|hey|hiya|hoi|hoi zaeme|gruee?zi( mitenand)?|gruess?ech|servus|moin|salut|"
        r"good (morning|afternoon|evening|night)|guten (morgen|tag|abend)|guete (morge|abig|tag)|"
        r"nice to meet you|freut mich)( there| robot| roboter)?$"
    ),
    "no": _words(
        r"no", r"nope", r"not now", r"later", r"no thanks?", r"nein", r"spaeter", r"nicht jetzt", r"nei",
        r"danke nein", r"nein danke",
    ),
    "staff": _words(
        r"staff", r"human", r"a person", r"real person", r"emergency", r"manager on duty",
        r"personal", r"mitarbeiter", r"notfall", r"jemand",
    ),
}


# A bare "yes" (up to three words, no question in it): the guest wants something, the robot asks what.
YES_WORDS = re.compile(
    r"\b(yes|yeah|yep|yup|sure|ok|okay|of course|absolutely|please do|ya|yah|ja|jawohl|gerne?|klar|natuerlich|jo)\b"
)
# Explicit words only (no speech-to-text slips like "chicken" or "check him").
EXPLICIT_CHECKIN = re.compile(
    r"\b(check ?in|check ins|checking in|check me in|register|registration|enrol+|sign (?:me )?(?:in|up)|"
    r"einchecken|einschecken|anmelden|anmeldung|registrieren|registrierung|aamaelde|iichecke)\b"
)


def rule_intent(text: str, strict: bool = False) -> str | None:
    """check_in / staff / no from keywords, or None. Check-in words win ("the receptionist told
    me to check in"); "no" only when nothing else matched."""
    t = normalise(unicodedata.normalize("NFC", text))
    if LOST_KEY.search(t):
        return "lost_key"
    if CARD_SERVICE.search(t):
        return "card"  # activate / reactivate the room card (before the negation check: "doesn't work")
    negated = re.search(r"\b(dont|do not|nicht|kein)\b", t)
    if EXPLICIT_CHECKIN.search(t) and not negated:
        return "check_in"
    if RULES["staff"].search(t):
        return "staff"
    if RULES["greeting"].search(t):
        return "greeting"
    if RULES["no"].search(t):
        return "no"
    if YES_WORDS.search(t) and len(t.split()) <= 3 and not QUESTION_WORDS.search(t) and not negated:
        return "yes"
    return None


def decide(rule: str | None, router: str | None) -> str:
    """Combine the signals. Returns lost_key / check_in / staff / no / question / greeting / yes / unclear.
    Rule "card" = card service (activate / reactivate), from CARD_SERVICE."""
    if rule == "card":
        # "My card stopped working": the card is there, so it is the card service, not a lost key
        # (the router tends to say lost_key here).
        return "check_in"
    if "lost_key" in (rule, router):
        return "lost_key"
    if "check_in" in (rule, router):
        return "check_in"
    for intent in ("staff", "no", "question", "greeting", "yes"):
        if intent in (rule, router):
            return intent
    return "unclear"
