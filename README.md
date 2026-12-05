# Guest identity check for a hotel concierge robot

**Team registeredUsers** · Hack Apertus Basel · Challenge partner Helbling: *Apertus Identity Check: Can a robot verify its guest?*

[Demo video](TODO) · [Technical report (PDF)](registeredUsers_Report.pdf) · [Technical report (Markdown)](technical_report.md)

A privacy-first identity check for a hotel robot. It confirms the guest before the robot reactivates a lost or broken room card.

<p align="center"><img src="docs/images/robot-answer.png" width="720" alt="Robot screen answering a guest question"></p>

## What it does

- **Three factors:** a signed QR room card, the face with a live head-turn challenge, and the voice saying fresh random digits.
- **Code decides, Apertus talks.** Local models (YuNet, SFace, WeSpeaker) and plain code decide every identity check. Apertus v1.5 is only the language layer: speech to text, intent, attack flags, short answers.
- **No photos, no recordings.** Only a 128-d face template and a 256-d voice template are stored, with the guest's consent.
- **Accessible.** Three guest types: standard, deaf / no speech (screen and keyboard), blind (voice only). English and German.

| Head-turn liveness | Apertus agents and guard | Reception: guest + QR card |
| --- | --- | --- |
| ![Head turn](docs/images/robot-head-turn.png) | ![Agents panel](docs/images/robot-agents.png) | ![Reception](docs/images/reception.png) |

## How it works

```mermaid
flowchart LR
  R[Reception<br/>guest + consent + QR card] --> S[Robot scans card]
  S --> F[Face + head-turn liveness<br/>YuNet + SFace]
  F --> V[Voice: random digits<br/>WeSpeaker + Apertus STT]
  V --> T[One-time token<br/>card reactivated]
  F -. 3 fails .-> X[Call staff]
  V -. 3 fails .-> X
```

| Apertus agent | Job | Sees guest data? |
| --- | --- | --- |
| listener | Speech clip → text | No |
| router | Text → intent label | No |
| guard | Text → attack label (regex rules run first) | No |
| hotel | Public hotel facts → one sentence | No |
| stay | The guest's own booking → ≤ 2 sentences | Own booking only, after a card scan |

Everything runs on the hotel server except the Apertus calls. Apertus is open weights, so in production it runs on-premises too: only `LLM_BASE_URL` changes.

## Quickstart

Requirements: Node 20.19+, [`uv`](https://docs.astral.sh/uv/), Docker (optional), a webcam and microphone.

```bash
cp .env.example .env.local                 # fill in LLM_BASE_URL and LLM_API_KEY
bash src/scripts/download_models.sh        # face, voice, VAD, lip and TTS models → models/
docker compose up -d mongo                 # optional: without it, guests live in memory

cd src/server && uv sync && uv run uvicorn app.main:app --port 5181    # terminal 1
cd src/client && npm install && npm run dev                            # terminal 2
```

Then open <http://localhost:5180>:

1. `/guests`: add a guest with face and voice consent, then show the QR card on a phone.
2. `/`: tap to start, say or type "check in", show the card, turn your head, read the sentence.
3. `/`: say "I lost my key" and go through the room number, face and voice checks.

`/?staff` adds the Apertus agents panel. API docs: <http://127.0.0.1:5181/docs>.

## Results

| | Apertus 8B | Apertus 70B |
| --- | --- | --- |
| Router / guard (held-out cases) | 19/19 · 23/24 | 19/19 · 23/24 |
| Speech to text, EN / DE word accuracy | 83–88 % / 68–71 % | 89–94 % / 87–93 % |
| Speech to text, median latency | 165–190 ms | 265–315 ms |

On 88 spoken commands (70B), there were 0 false check-ins. All tests use synthetic Piper voices. False-accept and false-reject rates on real people are not measured yet. See the report for details and limits.

```bash
cd src/server && uv run python ../eval/agents_eval.py apertus-v1-5-8b apertus-v1-5-70b
cd src/server && uv run python ../eval/commands_eval.py apertus-v1-5-8b apertus-v1-5-70b
```

## Repository

| Path | What it is |
| --- | --- |
| `src/server` | FastAPI backend: card, face, voice, liveness, Apertus agents, TTS |
| `src/client` | React + TypeScript robot screen and reception page |
| `src/eval` | Agent and speech evaluations |
| `src/scripts` | Model download, Apertus CLI |
| `docs/` | Feature docs: [robot screen](docs/robot-screen.md), [face match](docs/face-match.md), [TTS](docs/tts.md) |
| `technical_report.md` | Architecture, evaluation, limitations |
| `challenge_description.md` | The challenge brief |

## Team

Anna Charankova, Artur Paulouski, Denis Leonov, Mykhailo Huk, Yauheni Dashko.

## License

Code: [Apache-2.0](LICENSE). Report: CC BY 4.0. The models keep their own licences (Apache-2.0, MIT, CC BY 4.0, CC0; Piper TTS is GPL-3.0). The full list is in the [technical report](technical_report.md#3-use-of-apertus-and-other-models).

Made for [Hack Apertus](https://hackapertus.ch/). The submission follows the [T&C](https://hackapertus.ch/terms-and-conditions) and the [model requirements](https://hackapertus.notion.site/basel-challenges-model-requirements).
