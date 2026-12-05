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

from .checkin import normalise as _normalise


def normalise(text: str) -> str:
    """Lower case, ASCII, words only, with contractions joined again: the shared normalise turns
    "doesn't" into "doesn t", and the rules below are written as "doesnt", "dont", "cant", "wont".
    Without this, "my card doesn't work" missed the card service and "I don't want to check in"
    started a check-in."""
    return re.sub(r"\b(\w+n) t\b", r"\1t", _normalise(text))


def _words(*phrases: str) -> re.Pattern:
    return re.compile(r"\b(" + "|".join(phrases) + r")\b")


# Speech-to-text often hears "card" as "cart" or "kart". The robot only manages room cards, so these
# count as the card ("car" does not: "I lost my car keys" still matches "key").
CARD = r"(key|card|keycard|cart|kart)s?"
NET = r"(wi ?fi|wlan|wireless|internet|hotspot|network|netz)"
LOST_KEY = re.compile(
    r"\b(lost|lose|cant find|can not find|cannot find|forgot|left)\b.{0,25}\b" + CARD + r"\b|"
    # "I lost access to my room / my account": the only access the robot gives is the room card
    # (not the Wi-Fi: "I lost access to the wifi" stays a Wi-Fi question).
    r"\b(lost|lose|losing|cant get|cannot get)\b.{0,12}\baccess\b(?!.{0,20}\b" + NET + r"\b)|"
    r"\b(lost|lose|forgot|locked out of)\b.{0,25}\baccount\b(?!.{0,20}\b" + NET + r"\b)|"
    r"\b(zugang|zugriff)\b(?!.{0,20}\b" + NET + r"\b).{0,25}\b(verloren|weg|nicht mehr)\b|"
    r"\bkein(en)? (zugang|zugriff)\b(?!.{0,20}\b" + NET + r"\b)|"
    r"\blocked (myself )?out\b|\b(key|card|keycard)s? (is|are) (gone|missing)\b|\b(key|card|schluessel|karte)\b.{0,25}\b(verloren|vergessen|weg)\b|"
    r"\b(verloren|vergessen)\b.{0,25}\b(schluessel|karte)\b|\bausgesperrt\b|\bno key\b|\bkein(en)? schluessel\b|"
    # Getting into the room without a key ("can you help me get in the room", "I can't get into my room"):
    # the same service. Speech-to-text often mangles "keys" ("case", "kiss"); without this, only the router
    # model saw it, and the guard model flagged "get me in the room" as social engineering, so a router
    # miss or timeout refused a real guest. Safe for anyone: room number, booking question, face and
    # voice still follow.
    r"\b(can ?t|cannot|can not|could ?n ?t|could not|unable to) (get|go) (back )?(in|into|inside)\b.{0,12}\b(room|door)\b|"
    r"\b(get|let) me (back )?(in|into|inside)\b.{0,12}\broom\b|\bget (back )?(in|into|inside) (my|the|our) room\b|"
    r"\b(komme|komm|kommen)\b.{0,20}\bnicht\b.{0,12}\b(in|ins)\b.{0,10}\bzimmer\b|"
    r"\b(ins|in (mein|das|unser)) zimmer\b.{0,10}\b(zu )?(kommen|rein|hinein)\b"
)

# Two flows only (doors open only with a card): check-in, and a card problem. Every card problem - lost,
# "my card stopped working", "please reactivate my key" - is the lost-key flow (room number, booking
# question, face, voice), which ends with the card reactivated (a new card in a real hotel).
CARD_PROBLEM = re.compile(
    r"\bre ?activat\w*|\bre ?aktivier\w*|"
    r"\b" + CARD + r" (doesnt|does not|isnt|is not|wont|will not|stopped|has stopped|no longer) work\w*|"
    r"\b(karte|schluessel|zimmerkarte|keycard)\b.{0,15}\b(geht|funktioniert)\b.{0,10}\bnicht\b"
)
# "Please activate my card": the card from reception, so the check-in (it activates the card).
CARD_ACTIVATE = re.compile(r"\bactivat\w*|\baktivier\w*")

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
    if LOST_KEY.search(t) or CARD_PROBLEM.search(t):
        return "lost_key"  # any card problem (before the negation check: "doesn't work")
    if CARD_ACTIVATE.search(t):
        return "activate"  # activate the card from reception = the check-in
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
    Rule "activate" = activate the card from reception (CARD_ACTIVATE): the check-in."""
    if rule == "activate":
        # "Please activate my card": the router tends to say lost_key here, but it is the check-in.
        return "check_in"
    if "lost_key" in (rule, router):
        return "lost_key"
    if "check_in" in (rule, router):
        return "check_in"
    for intent in ("staff", "no", "question", "greeting", "yes"):
        if intent in (rule, router):
            return intent
    return "unclear"
