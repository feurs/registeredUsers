"""The robot's script and system prompt, kept in prompts/robot_phrases.md (edited by the team).

Section "## 0. Who the robot is" is the system prompt: who the robot is, its tasks, how it
talks and the rules it never breaks. Every Apertus agent that writes words for a guest gets
it (agents.concierge). Narrow agents (router, guard, checker, interviewer) keep their own short
prompts: with the identity the interviewer started to change the meaning of security questions.
The file is re-read when it changes, so edits apply without restarting the server.

Also here: the "at most two sentences" rule. The prompt asks for it, and `limit_sentences`
enforces it on anything Apertus writes, because a model does not always obey.
"""

import re
from pathlib import Path
from threading import Lock

PATH = Path(__file__).with_name("prompts") / "robot_phrases.md"
MAX_SENTENCES = 2
MAX_CHARS = 180  # two short sentences never need more; longer = a run-on list

_lock = Lock()
_cache: dict = {"mtime": None, "text": "", "identity": ""}

# A sentence ends with . ! or ? followed by a space or the end ("06:30" and "Wi-Fi" are fine).
_END = re.compile(r"(?<=[.!?])[\"'»“”)]*(?=\s|$)")


def _load() -> None:
    mtime = PATH.stat().st_mtime if PATH.exists() else None
    if mtime == _cache["mtime"]:
        return
    text = PATH.read_text() if mtime else ""
    m = re.search(r"^## 0\..*?\n(.*?)(?=^## )", text, flags=re.S | re.M)
    body = m.group(1) if m else ""
    body = re.sub(r"^\*[^\n]*\*\s*$", "", body, flags=re.M)  # italic notes are for the team, not the model
    _cache.update(mtime=mtime, text=text, identity=re.sub(r"\n{3,}", "\n\n", body).strip())


def identity() -> str:
    """Section 0 of robot_phrases.md: the robot's system prompt (empty if the file is missing)."""
    with _lock:
        _load()
        return _cache["identity"]


def script() -> str:
    """The whole file (scenarios and phrases)."""
    with _lock:
        _load()
        return _cache["text"]


def sentences(text: str) -> list[str]:
    """Sentences, also split at line breaks; list markers and markdown are dropped."""
    text = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s+", "", text, flags=re.M)
    text = re.sub(r"[*_`#]+", "", text)
    parts = []
    for chunk in re.split(r"\n+", text):
        start = 0
        for m in _END.finditer(chunk):
            parts.append(chunk[start : m.end()].strip())
            start = m.end()
        if chunk[start:].strip():
            parts.append(chunk[start:].strip())
    return [p for p in parts if p]


def count_sentences(text: str) -> int:
    return len(sentences(text))


def limit_sentences(text: str, n: int = MAX_SENTENCES, max_chars: int = MAX_CHARS) -> str:
    """Keep the first n sentences (and at most max_chars): the robot never talks longer than that."""
    out = " ".join(sentences(text)[:n])
    if len(out) > max_chars:
        cut = out[:max_chars]
        stop = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
        if stop > max_chars // 3:
            out = cut[: stop + 1]
        else:
            comma = max(cut.rfind(", "), cut.rfind("; "))
            out = (cut[:comma] if comma > max_chars // 3 else cut.rsplit(" ", 1)[0]).rstrip(" ,;:") + "."
    if out and out[-1] not in ".!?…":
        # Cut off mid-sentence (token limit): end at the last comma rather than mid-phrase.
        comma = max(out.rfind(", "), out.rfind("; "))
        out = (out[:comma] if comma > len(out) // 2 else out).rstrip(" ,;:") + "."
    return out
