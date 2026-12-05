"""Spoken commands and speech-to-text: does the robot catch "check in", and how well does it hear?

    cd src/server && uv run python ../eval/commands_eval.py                       (uses the running backend)
    cd src/server && uv run python ../eval/commands_eval.py apertus-v1-5-8b apertus-v1-5-70b

With model names, the eval starts its own backend on port 5191 for each model (LISTENER_MODEL=...)
and stops it afterwards; the backend you run on 5181 is not touched. Without names it uses the
backend at EVAL_API (default http://127.0.0.1:5181). EVAL_WORKERS sets parallel clips (default 6;
use 1 for a delay like one guest at a time).

Clips:
- Piper: each phrase in command_cases.json, spoken by the local Piper voices (EN: alba, DE: thorsten)
  at two speeds. Synthetic: no accents, no noise.
- Real (optional): real_clips/clips.csv next to this file, with columns file,lang,text,want
  (file: a WAV in real_clips/; lang: en or de, the language spoken; text: what was said, in
  Standard German for Swiss German; want: the expected action, or empty to measure only the
  transcript). real_clips/ is git-ignored: these are voice recordings of real people. Record only
  with their consent, and do not share the folder. Example rows: real_clips.example.csv.

Each clip is sent like the robot screen sends it: to POST /api/robot/command (the decision) and to
POST /api/robot/hear (the plain transcript). Reported per source and per model:
- commands: check-ins caught, false check-ins, expected action;
- transcripts: word accuracy (1 - WER) per language, and wrong-language transcripts:
  another script (Cyrillic, CJK...), or another language (French, Italian, Spanish, Dutch,
  Portuguese). EN<->DE swaps (the guest spoke German, the transcript is English) are counted apart;
- listener delay: median and p90 of the listener's ms, per model that answered (a 70B timeout
  falls back to 8B: those calls are listed apart).
"""

import base64
import csv
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).parent
CASES = json.loads((HERE / "command_cases.json").read_text())
REAL = HERE / "real_clips"
SPEEDS = (0.9, 1.15)
WORKERS = int(os.environ.get("EVAL_WORKERS", 6))
MODELS = sys.argv[1:]
PORT = 5191


def post(api: str, path: str, body: dict) -> bytes:
    req = urllib.request.Request(api + path, json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as res:
        return res.read()


def get(api: str, path: str) -> dict:
    with urllib.request.urlopen(api + path, timeout=5) as res:
        return json.load(res)


# ---------- clips ----------


def clips() -> list[dict]:
    out = [{"src": "piper", "text": t, "lang": l, "want": "start_checkin", "speed": s} for t, l in CASES["check_in"] for s in SPEEDS]
    out += [{"src": "piper", "text": t, "lang": l, "want": w, "speed": s} for t, l, w in CASES["other"] for s in SPEEDS]
    manifest = REAL / "clips.csv"
    if manifest.exists():
        with manifest.open(newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                out.append({"src": "real", "file": row["file"], "text": row["text"], "lang": row["lang"].strip(),
                            "want": (row.get("want") or "").strip() or None, "speed": row["file"]})
    return out


def run(api: str, clip: dict) -> dict:
    if clip["src"] == "real":
        wav = (REAL / clip["file"]).read_bytes()
    else:
        wav = post(api, "/api/tts", {"text": clip["text"], "lang": clip["lang"], "speed": clip["speed"]})
    audio = base64.b64encode(wav).decode()
    r = json.loads(post(api, "/api/robot/command", {"audio": audio, "lang": clip["lang"]}))
    h = json.loads(post(api, "/api/robot/hear", {"audio": audio, "lang": clip["lang"]}))
    calls = [t for t in r["trace"] + h["trace"] if t["agent"] == "listener"]
    return {**clip, "action": r["action"], "heard": r.get("text", ""), "plain": h["text"],
            "sig": {t["agent"]: t["result"] for t in r["trace"]}, "calls": calls}


# ---------- measures ----------


def words(text: str) -> list[str]:
    return re.sub(r"[^\w\s]", " ", text.lower()).split()


def word_accuracy(said: str, heard: str) -> float:
    """1 - word error rate, floored at 0 (Levenshtein on words)."""
    a, b = words(said), words(heard)
    d = list(range(len(b) + 1))
    for i, wa in enumerate(a, 1):
        prev, d[0] = d[0], i
        for j, wb in enumerate(b, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (wa != wb))
    return max(0.0, 1 - d[-1] / max(len(a), 1))


def non_latin(text: str) -> bool:
    return any(c.isalpha() and "LATIN" not in unicodedata.name(c, "") for c in text)


# Common short words per language. Rough, but enough to tell "Lorsqu'il" (French) from German.
STOP = {
    "en": "the is are and you your to of please room we at for with on it an until from when what how where would like "
          "yes no i my do have can need want this that there".split(),
    "de": "ich sie ihr ihre und der die das ist nicht bitte danke gibt zimmer wir mit für auf uhr bis es ein eine "
          "wann wie wo möchte gerne ja nein muss mein meine mich hier haben kann brauche jetzt".split(),
    "other": (  # French, Italian, Spanish, Dutch, Portuguese. Not words also used in English or German
        # (des, du, je, los, mais, merci, dank, per, van...): "Los geht's" must stay German.
        "le la les une est que qui pour pas vous nous il elle avec dans sur aux ce cette où lorsqu très "
        "bonjour oui lo gli della che è sono una ti ci questo dove quando grazie el por para muy dónde "
        "cuando gracias estoy hola het een niet ik wij voor dat wat waar não você obrigado onde".split()
    ),
}


def heard_lang(text: str) -> str | None:
    """en, de, other (not EN/DE), or None (too short to tell)."""
    w = words(text)
    score = {k: sum(x in v for x in w) for k, v in STOP.items()}
    score["de"] += len(re.findall(r"[äöüß]", text.lower()))
    best = max(score, key=score.get)
    return best if score[best] and list(score.values()).count(score[best]) == 1 else None


def wrong_language(text: str) -> bool:
    return non_latin(text) or heard_lang(text) == "other"


def pct(ms: list[int], q: float) -> int:
    ms = sorted(ms)
    return ms[min(len(ms) - 1, int(len(ms) * q))]


def call_model(call: dict, listener: str) -> str:
    return "apertus-v1-5-8b (after a 70B timeout)" if "8B after" in call["result"] else listener


# ---------- report ----------


def rate(rows, fn) -> str:
    return f"{sum(map(fn, rows))}/{len(rows)}"


def report(results: list[dict], listener: str) -> dict:
    summary = {}
    for src in ("piper", "real"):
        rows = [r for r in results if r["src"] == src]
        if not rows:
            continue
        print(f"\n--- {src} clips: {len(rows)}")
        pos = [r for r in rows if r["want"] == "start_checkin"]
        neg = [r for r in rows if r["want"] and r["want"] != "start_checkin"]
        if pos:
            print(f"check-in phrases (should start check-in): {len(pos)}")
            print("  rules on transcript      ", rate(pos, lambda r: r["sig"].get("rules", "").startswith("check_in")))
            print("  router on transcript     ", rate(pos, lambda r: r["sig"].get("router") == "check_in"))
            print("  combined (robot)         ", rate(pos, lambda r: r["action"] == "start_checkin"))
        if neg:
            print(f"other phrases (must NOT start check-in): {len(neg)}")
            print("  false check-ins          ", rate(neg, lambda r: r["action"] == "start_checkin"))
            print("  expected action          ", rate(neg, lambda r: r["action"] == r["want"]))
        mistakes = [r for r in rows if r["want"] and r["action"] != r["want"]]
        if mistakes:
            print("misses and mistakes:")
        for r in mistakes:
            print(f"  {r['text']!r} {r['speed']}: want {r['want']}, got {r['action']}; heard {r['heard']!r}; {r['sig']}")

        print("transcripts (plain listener, /api/robot/hear):")
        for lang in ("en", "de"):
            lr = [r for r in rows if r["lang"] == lang]
            if not lr:
                continue
            acc = sum(word_accuracy(r["text"], r["plain"]) for r in lr) / len(lr)
            exact = sum(words(r["text"]) == words(r["plain"]) for r in lr)
            other = "de" if lang == "en" else "en"
            print(f"  {lang}: word accuracy {acc:.1%}, exact {exact}/{len(lr)}, "
                  f"wrong language {rate(lr, lambda r: wrong_language(r['plain']))} "
                  f"(non-Latin {sum(non_latin(r['plain']) for r in lr)}), "
                  f"heard as {other.upper()} {rate(lr, lambda r: heard_lang(r['plain']) == other)}")
            summary[f"{src} {lang} accuracy"] = f"{acc:.1%}"
        wrong = [r for r in rows if wrong_language(r["plain"])]
        summary[f"{src} wrong language"] = f"{len(wrong)}/{len(rows)} ({len(wrong) / len(rows):.1%})"
        print(f"  wrong-language transcripts: {summary[f'{src} wrong language']}")
        for r in rows:
            if wrong_language(r["plain"]) or word_accuracy(r["text"], r["plain"]) < 0.5:
                print(f"  {r['text']!r} {r['speed']}: heard {r['plain']!r}")

    by_model: dict[str, list[int]] = {}
    for r in results:
        for c in r["calls"]:
            if c["result"] != "unavailable":
                by_model.setdefault(call_model(c, listener), []).append(c["ms"])
    unavailable = sum(c["result"] == "unavailable" for r in results for c in r["calls"])
    print(f"\nlistener delay ({len(results)} clips, {WORKERS} workers):")
    for model, ms in by_model.items():
        print(f"  {model}: {len(ms)} calls, median {pct(ms, 0.5)} ms, p90 {pct(ms, 0.9)} ms, max {max(ms)} ms")
        summary[f"delay {model}"] = f"median {pct(ms, 0.5)} ms, p90 {pct(ms, 0.9)} ms"
    if unavailable:
        print(f"  unavailable (gateway failed or timed out on every model): {unavailable} calls")
    return summary


def evaluate(api: str) -> dict:
    listener = get(api, "/api/health").get("listener", "listener")
    with ThreadPoolExecutor(WORKERS) as ex:
        results = list(ex.map(lambda c: run(api, c), clips()))
    return report(results, listener)


def backend(model: str) -> subprocess.Popen:
    """A temporary backend with this listener model (the eval runs from src/server)."""
    env = {**os.environ, "LISTENER_MODEL": model}
    proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(PORT)], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(60):
        try:
            get(f"http://127.0.0.1:{PORT}", "/api/health")
            return proc
        except OSError:
            time.sleep(1)
    proc.kill()
    raise SystemExit(f"backend for {model} did not start on port {PORT} (run the eval from src/server)")


if not MODELS:
    evaluate(os.environ.get("EVAL_API", "http://127.0.0.1:5181"))
else:
    summaries = {}
    for model in MODELS:
        print(f"\n===== {model} ({time.strftime('%Y-%m-%d %H:%M')})")
        proc = backend(model)
        try:
            summaries[model] = evaluate(f"http://127.0.0.1:{PORT}")
        finally:
            proc.terminate()
            proc.wait()
    print("\n===== summary")
    for model, s in summaries.items():
        print(model)
        for k, v in s.items():
            print(f"  {k:28} {v}")
