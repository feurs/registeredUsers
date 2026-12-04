"""Spoken-command recognition: does the robot catch "check in" (and not mistake other things)?

    cd src/server && uv run python ../eval/commands_eval.py      (backend must be running)

Each phrase in command_cases.json is spoken by the local Piper voices (EN: alba, DE: thorsten)
at two speeds and sent as audio to POST /api/robot/command, exactly like the robot screen does.
Reports each signal on its own (rules and router on the plain transcript, rules on the hinted one) and the
combined decision. Synthetic voices only: real guests (accents, noise) still need testing.
"""

import base64
import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

API = "http://127.0.0.1:5181"
CASES = json.loads(Path(__file__).with_name("command_cases.json").read_text())
SPEEDS = (0.9, 1.15)


def post(path: str, body: dict) -> bytes:
    req = urllib.request.Request(API + path, json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as res:
        return res.read()


def run(case):
    text, lang, want, speed = case
    wav = post("/api/tts", {"text": text, "lang": lang, "speed": speed})
    r = json.loads(post("/api/robot/command", {"audio": base64.b64encode(wav).decode(), "lang": lang}))
    sig = {t["agent"]: t["result"] for t in r["trace"]}
    return {"text": text, "speed": speed, "want": want, "action": r["action"], "heard": r.get("text", ""), "sig": sig}


cases = [(t, l, "start_checkin", s) for t, l in CASES["check_in"] for s in SPEEDS]
cases += [(t, l, want, s) for t, l, want in CASES["other"] for s in SPEEDS]
with ThreadPoolExecutor(6) as ex:
    results = list(ex.map(run, cases))

pos = [r for r in results if r["want"] == "start_checkin"]
neg = [r for r in results if r["want"] != "start_checkin"]


def rate(rows, fn):
    return f"{sum(map(fn, rows))}/{len(rows)}"


print(f"check-in phrases (should start check-in): {len(pos)}")
print("  rules on transcript      ", rate(pos, lambda r: r["sig"].get("rules", "").startswith("check_in")))
print("  router on transcript     ", rate(pos, lambda r: r["sig"].get("router") == "check_in"))
print("  hinted transcript (rules)", rate(pos, lambda r: "hinted: check_in" in r["sig"].get("rules", "") or r["sig"].get("rules") == "check_in"))
print("  combined (robot)         ", rate(pos, lambda r: r["action"] == "start_checkin"))
print(f"other phrases (must NOT start check-in): {len(neg)}")
print("  false check-ins          ", rate(neg, lambda r: r["action"] == "start_checkin"))
print("  expected action          ", rate(neg, lambda r: r["action"] == r["want"]))
print("\nmisses and mistakes:")
for r in results:
    if r["action"] != r["want"]:
        print(f"  {r['text']!r} x{r['speed']}: want {r['want']}, got {r['action']}; heard {r['heard']!r}; {r['sig']}")
