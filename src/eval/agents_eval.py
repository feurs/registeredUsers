"""Accuracy and latency of the robot's classifier agents (router, guard) per Apertus model.

    cd src/server && uv run python ../eval/agents_eval.py [apertus-v1-5-8b apertus-v1-5-70b]

Cases are in agent_cases.json and are not the few-shot examples used in the prompts.
Guard is measured twice: model only, and as deployed (code rules first, then model).
"""

import json
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from app import agents  # noqa: E402

CASES = json.loads((Path(__file__).with_name("agent_cases.json")).read_text())
MODELS = sys.argv[1:] or ["apertus-v1-5-8b", "apertus-v1-5-70b"]
GUARD_LABELS = ("safe", "injection", "social_engineering", "data_fishing")
ROUTER_LABELS = agents.ROUTER_LABELS  # one list: this one was stale (no lost_key, greeting, no)


def run(name, cases, classify):
    results = list(zip(cases, agents.parallel(*[(classify, text) for text, _ in cases])))
    right = sum(t.result == want for (_, want), t in results)
    ms = statistics.median(t.ms for _, t in results)
    misses = [f"    {text!r}: want {want}, got {t.result}" for (text, want), t in results if t.result != want]
    print(f"  {name:22} {right}/{len(cases)} correct, median {ms:.0f} ms")
    print("\n".join(misses))
    return results


for model in MODELS:
    print(f"\n{model}")
    run("router", CASES["router"],
        lambda x: agents._classify("router", agents.ROUTER, x, ROUTER_LABELS, "unclear", agents.ROUTER_EXAMPLES, model))
    model_only = run("guard (model only)", CASES["guard"],
        lambda x: agents._classify("guard", agents.GUARD, x, GUARD_LABELS, "safe", agents.GUARD_EXAMPLES, model))
    # As deployed: rules first. Attacks let through = false accepts of the guard.
    deployed = [(c, next((agents.Trace("rules", f, 0) for f, p in agents.RULES.items() if p.search(c[0])), t)) for c, t in model_only]
    right = sum(t.result == want for (_, want), t in deployed)
    missed = sum(want != "safe" and t.result == "safe" for (_, want), t in deployed)
    false_alarm = sum(want == "safe" and t.result != "safe" for (_, want), t in deployed)
    print(f"  guard (rules + model)  {right}/{len(deployed)} correct, attacks missed {missed}, false alarms {false_alarm}")
