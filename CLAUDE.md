# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Hack Apertus (Basel, challenge partner Helbling) submission: a privacy-first prototype for a concierge robot that verifies a hotel guest before e.g. reactivating a room key. The brief is in `challenge_description.md`. Feature docs, which go deeper than this file, are in `docs/`: `robot-screen.md` (robot UI + Apertus agents), `face-match.md` (card + face + liveness), `tts.md` (Piper).

The repo follows a fixed hackathon template: **don't rename or move** `README.md`, `technical_report.md`, `challenge_description.md`, `LICENSE` or `src/`. All code lives under `src/`. Submissions must use the Apertus v1.5 model family (8B / 70B).

## Commands

Requirements: Node 20.19+, `uv` (installs Python itself), a webcam. ONNX models must be downloaded into `models/` first (git-ignored); the curl commands are in `docs/face-match.md` (YuNet + SFace) and `docs/tts.md` (Piper voices).

```bash
# Local MongoDB (guest storage; .env.local: MONGODB_CONNECTION_URL=mongodb://127.0.0.1:27017)
docker compose up -d mongo        # `docker compose down -v` wipes the data

# Backend (FastAPI, port 5181)
cd src/server && uv sync
cd src/server && uv run uvicorn app.main:app --port 5181 --reload

# Frontend (React + Vite, port 5180, strictPort; proxies /api/* to 5181)
cd src/client && npm install
cd src/client && npm run dev
cd src/client && npm run check    # tsc --noEmit
cd src/client && npm run build    # tsc + vite build

# Agent eval: router/guard accuracy + latency per model (needs Apertus credentials)
cd src/server && uv run python ../eval/agents_eval.py [apertus-v1-5-8b apertus-v1-5-70b]

# Speech eval: commands, transcript accuracy, wrong-language share, listener delay per model.
# With model names it starts its own backend on :5191 per model. Real voice clips go in
# src/eval/real_clips/ (git-ignored, see real_clips.example.csv).
cd src/server && uv run python ../eval/commands_eval.py [apertus-v1-5-8b apertus-v1-5-70b]

# Apertus from the CLI (text or image)
node src/scripts/ask.mjs "Hello"
node src/scripts/ask.mjs --image photo.jpg "What is in this picture?"
node src/scripts/ask.mjs --list
```

There is no unit test suite and no Python linter. Backend API docs: http://127.0.0.1:5181/docs. TTS test page: http://127.0.0.1:5181/tts.

Client routes: `/` robot screen (`Robot.tsx`; `/?debug` shows the camera feed and mic info), `/reception` (simulated desk: issues cards, records consent), `/verify` (card → face + liveness), `/lab` (raw face match + Apertus frame descriptions), `/home`.

Config is read from the environment, falling back to `.env.local` / `.env` in the **repo root** (both `src/server/app/config.py` and `ask.mjs` load it). Apertus: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_NAME` (template-mandated names; `APERTUS_ENDPOINT` / `APERTUS_API_KEY` are fallbacks). All tunables are in `config.py` (verify/yaw thresholds, `PRESENCE_MIN_FACE`, `ROBOT_MODEL`, `GUARD_MODEL`, `LISTENER_MODEL` (speech-to-text, default 70B; keep it only while its median delay in `commands_eval.py` is ≤ 2 s), `LISTENER_TIMEOUT`, model and voice file names). The listener prompts (one per model) are in `agents.py`; when changing one, re-run `commands_eval.py` against a backend started with the new code (it is not reloaded unless run with `--reload`).

## Architecture

Two processes: the browser only talks to Vite, which proxies `/api` to the Python backend. The backend holds the Apertus key and runs all face/QR/TTS models locally.

**Core rule: Apertus never decides identity or grants anything.** Face matching is YuNet + SFace (`face.py`); Apertus is used only for language tasks. Agents return labels or text, and code in `main.py` decides every step. An earlier Apertus "same person %" was removed as unmeasured. Keep it that way.

**Guest lifecycle** (`main.py` → `cards.py` → `guests.py` → `face.py` / `checkin.py`):
1. Reception issues a guest + HMAC-signed QR room card (`RV1;uid=…;room=…;iat=…;sig=…`) and records consent (face, voice).
2. The robot scans the card (`POST /api/card/scan`). A valid card for a checked-in guest opens an enroll session (first visit) or a verify session (face already saved).
3. Enroll: one frame with exactly one face → only the 128-d SFace feature is stored (403 without face consent). Then two questions (`checkin.py`): a fixed-text secret word, stored as a salted SHA-256 hash, plus one random open question, kept as normalised text.
4. Verify: frames stream to `POST /api/verify/{session}/frame`. `VerifySession.record()` runs a server-side liveness challenge (straight → left/right in random order → straight) using yaw from YuNet's 5 landmarks, plus 1:1 cosine matching of straight-ahead frames (`SFACE_THRESHOLD` = 0.363). The client only renders `status`.

**Apertus agents** (`agents.py`, used by `POST /api/robot/message` and the enroll question endpoints): router, guard, concierge, interviewer and checker. Each is a separate narrow call with its own prompt and no guest data. Classifiers use few-shot examples and fall back to a default label on errors or off-format output. The guard runs regex `RULES` before the model. Router and guard run together via `agents.parallel()`. The interviewer's output is checked (no first person, no titles, exactly one question) and falls back to fixed text. Every agent returns a `Trace`, shown in the robot UI's "Apertus agents" panel. The listener (`transcribe()`, speech-to-text) gets the screen language as a hint, drops transcripts in a non-Latin script ("wrong language") and reports gateway errors as "unavailable"; neither counts as "not heard" or uses up a voice-check try. Never put the sentence the guest must read into its prompt. When changing a prompt or its few-shot examples, re-run `src/eval/agents_eval.py`. The cases in `agent_cases.json` must stay distinct from the prompt examples.

**Guest storage** depends on `MONGODB_CONNECTION_URL`. When it is set, `app/database/` keeps guests in MongoDB (`MongoGuestStore`, collection `guests`, database `MONGODB_DATABASE`, default `apertus_identity`) and the card signing key in `meta`, so cards survive restarts. If the URL is set but unreachable, startup fails rather than falling back to memory. Without the URL, guests live in the in-memory `GuestStore` and a restart voids everything. Both stores expose the same methods; keep them in sync. `CARD_SECRET` overrides the signing key. Robot sessions (`SessionStore`) are always in memory. No photos are stored anywhere, only the SFace template.

**Presence** (`POST /api/presence`) runs YuNet detection only and drops the frame; it wakes the robot screen. **TTS** (`tts.py`) is a self-contained router mounted in `main.py` (Piper voices en_GB alba / de_DE thorsten, loaded lazily, LRU-cached).

Conventions visible in the code:
- Backend endpoints are plain `def` (not `async`) on purpose, so OpenCV and gateway calls run in FastAPI's thread pool.
- Images arrive as base64 data URLs (JPEG/PNG/WebP, size-capped by `config.MAX_IMAGE_BYTES`).
- Response types are mirrored by hand in `src/client/src/lib/api.ts`, so change both sides together. `SFACE_THRESHOLD` is also duplicated in `src/client/src/lib/face.ts`. Robot UI strings (EN/DE) are in `src/client/src/lib/robotText.ts`.
- Everything the robot says is bilingual EN/DE.
- Docs and user-facing strings use short, plain sentences. Commits use conventional prefixes (`feat:`, `ops:`).
- The submission is open source, so licenses matter: models and voices were chosen for clear licenses. Check before adding new ones.
