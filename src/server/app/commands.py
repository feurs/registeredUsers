"""What the guest wants, decided by code from several independent signals.

Right now the robot has one command: check in (register with the robot). Hotel questions
come later (config.QA_ENABLED). The robot's greeting asks "Would you like to check in with
me?", so a plain "yes" also means check in.

Signals: keyword rules here (deterministic, EN/DE, incl. typical speech-to-text slips) on
the plain transcript, the router agent on the same transcript, and the rules on a second,
hinted transcript (agents.LISTENER_HINT). A missed "check in" is worse than a false one
(which only makes the robot ask for the card, and the card and face checks still follow),
so any signal for check-in wins. Measured in src/eval/commands_eval.py.

Tried and dropped: an Apertus agent classifying the intent straight from the audio answered
"check_in" for every phrase, including "Nein danke" and "There is water on the floor".
"""

import re
import unicodedata

from .checkin import normalise


def _words(*phrases: str) -> re.Pattern:
    return re.compile(r"\b(" + "|".join(phrases) + r")\b")


RULES = {
    "check_in": _words(
        # EN, incl. what speech-to-text makes of "check in"
        r"check ?ins?", r"checking in", r"chicken", r"check me", r"check him", r"check hin", r"check inn", r"register", r"registration", r"enrol+",
        r"sign (?:me )?(?:in|up)", r"set (?:me |it )?up", r"get started", r"lets (?:start|begin)", r"lets go",
        r"lets do (?:it|this)", r"yes", r"yeah", r"yep", r"yup", r"sure", r"ok", r"okay", r"of course",
        r"absolutely", r"please do", r"ya", r"yah",
        # DE / CH
        r"einchecken", r"einschecken", r"anmelden", r"anmeldung", r"registrieren", r"registrierung", r"ja",
        r"jawohl", r"gerne?", r"klar", r"natuerlich", r"los gehts", r"fangen wir an", r"machen wir",
        r"aamaelde", r"iichecke", r"jo",
    ),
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


def rule_intent(text: str) -> str | None:
    """check_in / staff / no from keywords, or None. Check-in words win ("the receptionist told
    me to check in"); "no" only when nothing else matched."""
    t = normalise(unicodedata.normalize("NFC", text))
    if RULES["check_in"].search(t) and not re.search(r"\b(dont|do not|nicht|kein)\b", t):
        return "check_in"
    if RULES["staff"].search(t):
        return "staff"
    if RULES["greeting"].search(t):
        return "greeting"
    if RULES["no"].search(t):
        return "no"
    return None


def decide(rule: str | None, router: str | None, hinted_rule: str | None = None) -> str:
    """Combine the signals. Returns check_in / staff / no / question / greeting / unclear.
    The hinted transcript only votes for check-in, never against a clear "no" or a call for staff."""
    if "check_in" in (rule, router) or (hinted_rule == "check_in" and not {"staff", "no"} & {rule, router}):
        return "check_in"
    for intent in ("staff", "no", "question", "greeting"):
        if intent in (rule, router):
            return intent
    return "unclear"
