"""Checks that every robot line has at most two sentences, in the phrase script and in the
robot's built-in texts.

    cd src/server && uv run python ../eval/phrases_check.py

Robot lines in robot_phrases.md are the plain paragraphs and **Robot / Screen:** lines;
headings, italic stage directions, tables, lists and guest input are skipped.
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
from app.prompts import count_sentences  # noqa: E402

MAX = 2
problems = []

md = (ROOT / "server/app/prompts/robot_phrases.md").read_text()
section = ""
for line in md.splitlines():
    t = line.strip()
    if t.startswith("## "):
        section = t
    if section.startswith("## 0.") or not t or t[0] in "#*|-`>" and not t.startswith("**R") and not t.startswith("**S"):
        continue
    if t.startswith("**") and not re.match(r"\*\*(Robot|Screen|Robot / Screen|Private audio)[^*]*:\*\*", t):
        continue
    text = re.sub(r"^\*\*[^*]+:\*\*\s*", "", t)
    if count_sentences(text) > MAX:
        problems.append(f"robot_phrases.md: {text}")

ts = (ROOT / "client/src/lib/robotText.ts").read_text()
for m in re.finditer(r"""(\w+):\s*(?:\([^)]*\)\s*=>\s*)?\n?\s*(['"`])((?:(?!\2).)+)\2""", ts):
    key, text = m.group(1), m.group(3)
    if key in ("hotel", "keyboard") or len(text) < 25:
        continue
    if count_sentences(re.sub(r"\$\{[^}]+\}", "X", text)) > MAX:
        problems.append(f"robotText.ts {key}: {text}")

print("\n".join(problems) if problems else f"All robot lines have at most {MAX} sentences.")
sys.exit(1 if problems else 0)
