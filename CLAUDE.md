# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Hack Apertus (Basel, challenge partner Helbling) submission: a privacy-first prototype for a concierge robot that verifies a hotel guest before e.g. reactivating a room key. The brief is in `challenge_description.md`. Feature docs, which go deeper than this file, are in `docs/`: `robot-screen.md` (robot UI, flows, Apertus agents, system prompt), `face-match.md` (card + face + liveness), `tts.md` (Piper).

The repo follows a fixed hackathon template: **don't rename or move** `README.md`, `technical_report.md`, `challenge_description.md`, `LICENSE` or `src/`. All code lives under `src/`. Submissions must use the Apertus v1.5 model family (8B / 70B).

## Commands

Requirements: Node 20.19+, `uv` (installs Python itself), a webcam. Local models must be downloaded into `models/` first (git-ignored): `bash src/scripts/download_models.sh` (skips files already there). The backend logs `Model missing: …` at startup and `/api/health` lists `missing_models`. The list lives in `config.MODEL_FILES` and the script: keep both in sync when adding a model. Licences and details are in `docs/face-match.md` (YuNet + SFace), `docs/tts.md` (Piper voices) and `docs/robot-screen.md` (WeSpeaker voice template, Silero speech detector, MediaPipe face landmarker for the lip check).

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
# Spoken-command eval: Piper speaks command_cases.json to /api/robot/command (backend must be running)
cd src/server && uv run python ../eval/commands_eval.py

# Every robot line ≤ 2 sentences (robot_phrases.md + robotText.ts)
cd src/server && uv run python ../eval/phrases_check.py

# Apertus from the CLI (text or image)
node src/scripts/ask.mjs "Hello"
node src/scripts/ask.mjs --image photo.jpg "What is in this picture?"
node src/scripts/ask.mjs --list
```

There is no unit test suite and no Python linter. Backend API docs: http://127.0.0.1:5181/docs. TTS test page: http://127.0.0.1:5181/tts.

Client routes: `/` robot screen (`Robot.tsx`; `/?staff` shows settings and the agents panel, `/?debug` also the camera feed), `/guests` (stands in for reception: add a guest with type and consent, get the QR, check out), `/verify` (card → face + liveness, checked-in guests only), `/lab` (raw face match + Apertus frame descriptions), `/home`.

Config is read from the environment, falling back to `.env.local` / `.env` in the **repo root** (both `src/server/app/config.py` and `ask.mjs` load it). Apertus: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_NAME` (template-mandated names; `APERTUS_ENDPOINT` / `APERTUS_API_KEY` are fallbacks). All tunables are in `config.py` (verify/yaw thresholds, `PRESENCE_MIN_FACE`, `VOICE_THRESHOLD`, `ROBOT_MODEL`, `GUARD_MODEL`, `STAY_MODEL`, `LISTENER_MODEL`, `VAD_MIN_SPEECH_MS`, model and voice file names).

## Architecture

Two processes: the browser only talks to Vite, which proxies `/api` to the Python backend. The backend holds the Apertus key and runs all face/QR/TTS models locally.

**Core rule: Apertus never decides identity or grants anything.** Face matching is YuNet + SFace (`face.py`); Apertus is used only for language tasks. Agents return labels or text, and code in `main.py` decides every step. An earlier Apertus "same person %" was removed as unmeasured. Keep it that way.

**Guest lifecycle** (`main.py` → `cards.py` → `guests.py` → `face.py` / `checkin.py`):
1. Reception issues a guest + HMAC-signed QR room card (`RV1;uid=…;room=…;iat=…;sig=…`) and records consent (face, voice).
2. The robot scans the card (`POST /api/card/scan`). A valid card for a checked-in guest opens an enroll session (first visit) or a verify session (face already saved).
3. Enroll (by `profile`): the face first, with the same head-turn liveness challenge as verify, streamed to `POST /api/enroll/{session}/frame` and compared with the challenge's own first straight frame (403 without face consent), then the voice (A: ≤6-word sentence read from the screen; C: ≤5 words repeated after the robot) or one random booking question (B; A when the voice fails), checked by code against `booking.py` (`checkin.ASKED`: last two phone digits or country travelled from; number of guests and check-out day are not asked, because a card alone unlocks them). Face feature and voice embedding are held in `EnrollSession`; `POST /api/enroll/{session}/complete` applies the profile's rule and only then stores the 128-d SFace feature and the voice template. The old secret word was removed; its hash fields are still read for old guests.
4. Verify: frames stream to `POST /api/verify/{session}/frame`. `VerifySession.record()` runs a server-side liveness challenge (straight → left/right in random order → straight) using yaw from YuNet's 5 landmarks, plus 1:1 cosine matching of straight-ahead frames (`SFACE_THRESHOLD` = 0.363). The client only renders `status`.
5. Voice (with voice consent): at enroll the guest says a short sentence (`/api/enroll/{session}/phrase`) and only a 256-d WeSpeaker embedding is kept. At verify the guest says fresh random digits (`/phrase`, `/voice`; 6 read from the screen, type C repeats 4, spoken slower): all but one must be in the transcript, in order, and the voice must match (`VOICE_THRESHOLD`). `/api/verify/{session}/complete` then issues a short-lived one-shot token.

**Robot flows** (details in `docs/robot-screen.md`): spoken or typed input goes to `POST /api/robot/command`, which returns an action (start_checkin, question, lost_key, call_staff, …). Public hotel information is answered by the hotel agent without any check. Questions about the stay need the room card only: `POST /api/question/card` gives a card-level token, and `POST /api/robot/ask` answers from that guest's mock booking (`booking.py`) and room details (`rooms.py`). Grants have a level (`card` / `verified`); only `verified` (face + voice) can reactivate a card. Wi-Fi: `POST /api/wifi` shows SSID and password for a valid card of a checked-in guest (card only, no face or voice). Two flows only (doors open only with a card): check-in (a card that is already active just gets "already checked in"), and every card problem (lost, not working, reactivate) as the lost-key flow: `POST /api/lost/identify` (room number, a lookup only) → face + liveness against that room's guests (the matching face picks the guest, `pick_by_face`) → voice, or one booking question only for a guest without a voice template (type B always; `/api/verify/{session}/question`, `/answer`; type B also gets it after a card scan instead of the voice) → `POST /api/keys/spare` records the card reactivation (mock lock system). At most three failed checks per guest, then staff.

**System prompt and script:** `src/server/app/prompts/robot_phrases.md` is the team's dialogue script. Its section 0 ("Who the robot is") is the robot's system prompt; `app/prompts.py` reads it (re-read on file change) and the two agents that write free text for guests (stay, hotel) get it. Most other sections are design spec, not built; the file header lists what is built. `prompts.limit_sentences` cuts any Apertus reply to two sentences / 180 chars. Built-in robot lines live in `robotText.ts`; run `phrases_check.py` after changing either file.

**Apertus agents** (`agents.py`, used by the robot and enroll endpoints): router, guard, stay, hotel and listener (speech-to-text, Apertus audio input; `transcribe_room` / `transcribe_booking` add step hints). Each is a separate narrow call with its own prompt; only the stay agent sees guest data (the verified guest's own booking). Classifiers use few-shot examples and fall back to a default label on errors or off-format output. The guard runs regex `RULES` before the model. Router and guard run together via `agents.parallel()`. `phrase` (interviewer) and `check_answer` (checker) are still defined but no longer called since check-in switched to booking questions. Every agent returns a `Trace`, shown in the robot UI's "Apertus agents" panel. When changing a prompt or its few-shot examples, re-run `src/eval/agents_eval.py`. The cases in `agent_cases.json` must stay distinct from the prompt examples.

**Guest storage** depends on `MONGODB_CONNECTION_URL`. When it is set, `app/database/` keeps guests in MongoDB (`MongoGuestStore`, collection `guests`, database `MONGODB_DATABASE`, default `apertus_identity`) and the card signing key in `meta`, so cards survive restarts. If the URL is set but unreachable, startup fails rather than falling back to memory. Without the URL, guests live in the in-memory `GuestStore` and a restart voids everything. Both stores expose the same methods; keep them in sync. Room information (`rooms.py`) works the same way: `room_info` collection (`MongoRoomStore`, seeded from `app/data/rooms.json` at startup, existing rooms left as edited) or the seed file in memory (`RoomStore`). `_default` applies to every room. Its Wi-Fi fields go to the screen only (`/api/wifi`); its `details` go to the stay agent only after verification, for the guest's own room. `CARD_SECRET` overrides the signing key. Robot sessions (`SessionStore`) are always in memory. No photos are stored anywhere, only the SFace template.

**Presence** (`POST /api/presence`) runs YuNet detection only and drops the frame; it wakes the robot screen. **TTS** (`tts.py`) is a self-contained router mounted in `main.py` (Piper voices en_GB alba / de_DE thorsten, loaded lazily, LRU-cached).

Conventions visible in the code:
- Backend endpoints are plain `def` (not `async`) on purpose, so OpenCV and gateway calls run in FastAPI's thread pool.
- Images arrive as base64 data URLs (JPEG/PNG/WebP, size-capped by `config.MAX_IMAGE_BYTES`).
- Response types are mirrored by hand in `src/client/src/lib/api.ts`, so change both sides together. `SFACE_THRESHOLD` is also duplicated in `src/client/src/lib/face.ts`. Robot UI strings (EN/DE) are in `src/client/src/lib/robotText.ts`.
- Everything the robot says is bilingual EN/DE.
- Docs and user-facing strings use short, plain sentences. Commits use conventional prefixes (`feat:`, `ops:`).
- The submission is open source, so licenses matter: models and voices were chosen for clear licenses. Check before adding new ones.
