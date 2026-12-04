# Apertus Identity Check (Hack Apertus Basel, Helbling challenge)

Team repo for the Helbling challenge "Apertus Identity Check – Can a Robot Verify Its Guest?".
Full brief: `challenge_description.md`. Deadline: **Sat 5 Dec 2026, 14:30 CET**, no extension.

## The problem
A hotel guest's key card stops working at night and no concierge is around. A concierge robot must
verify that the person in front of it is the registered guest before it reactivates the key.
We build a **standalone, privacy-first verification prototype**. The robot itself is out of scope;
hotel systems (booking, key management, passport scanner, key writer) are **mocked**.

Two flows:
1. **Check-in (secondary):** a human receptionist verifies the passport; the robot enrolls the guest
   (face embedding, secret word, key card UID) with consent. Photos are discarded.
2. **Night verification (main):** the robot checks the guest against the check-in record and decides
   GRANT / DENY / ESCALATE.

## Hard rules (breaking them disqualifies the team)
- **Apertus v1.5 does the core AI work.** Models: `apertus-v1-5-8b`, `apertus-v1-5-70b` (tool calls),
  `-thinking` variants (no tool calls). Gateway is OpenAI-compatible, env `LLM_NAME`, `LLM_BASE_URL`, `LLM_API_KEY`.
- **At runtime only Apertus + open-weights models** (face, STT, TTS, OCR...). No closed APIs
  (no OpenAI, Azure Face, ElevenLabs, Google...). Any tool is fine during development.
- **Every model used** goes into `technical_report.md` and `docs/` with version, role, licence, limitations.
- Must be deployable on-prem / air-gapped / Swiss sovereign cloud.
- **Synthetic identity documents only**, marked as non-valid. No real personal data.
- Keep the template layout: code in `src/`, `technical_report.md` in root, final `TeamName_Report.pdf` in root.

## Never commit
`.env*` (except `.env.example`), the API key, model weights (`*.onnx` etc.), photos or video of people,
face features. The repo is **public**.

## Privacy rules for code
- Camera frames are processed in memory and dropped. Never write frames to disk or logs.
- Store only what verification needs: face embedding (not photo), hashes of doc number / secret word.
- Audit log holds only time, room, which factors passed, decision. No images, no features, no names.
- Booking data never goes into the dialogue model's context (it could leak it). A separate Apertus call
  compares the guest's answer with the expected value and returns only match / no match.

## Verification design
Factors, each returns structured evidence:
1. **Key card** (possession): card UID → room, booking active. Plain code, mocked key API. Prototype: QR on a printed card.
2. **Passport** (possession): Apertus reads the visual zone from a photo; code parses the MRZ and checks
   check digits; Apertus does fuzzy name matching (transliteration, typos); doc-number hash vs check-in.
3. **Knowledge**: 2 random open questions from a pool (check-in date, guests, secret word...). The code
   picks the question, Apertus phrases it (EN/DE), a separate Apertus call judges the answer.
   Never reveal which answer was wrong. Max 3 attempts.
4. **Face** (inherence): YuNet + SFace, cosine ≥ threshold vs enrolled embedding. Liveness: random
   instruction (turn head, blink) chosen per attempt.
5. **Manipulation detector**: Apertus flags social engineering / prompt injection ("I'm the manager",
   "urgent", "ignore your rules", fishing for booking data).

Decision is made by **deterministic rules in code, not by the model**. Apertus has no tool that grants a key.
- key card ✓ AND knowledge ✓ → GRANT
- passport ✓ AND (knowledge ✓ OR face ✓) → GRANT
- knowledge only → ESCALATE (never grant on knowledge alone)
- booking inactive → DENY
- any manipulation flag → ESCALATE
- 3 failed attempts → ESCALATE
Apertus writes the human-readable explanation of the decision.

Evidence shape:
```json
{"key_card":{"match":true,"room":214},"document":{"match":true,"mrz_valid":true,"name_similarity":"high"},
 "knowledge":{"asked":2,"correct":2},"face":{"match":true,"score":0.71,"liveness":true},"risk_flags":[]}
```

## Dev network
```
iPhone --Continuity Camera--> Camera Mac (Denis): browser + React client (Vite :5180)
                                   | /api/*  via Tailscale (WireGuard)
                                   v
                              MacBook Air: FastAPI backend :5181 (face, guests, sessions, Apertus calls)
                                   | HTTPS
                                   v
                              Apertus, Keera gateway (CSCS, Switzerland)
```
- **Camera Mac**: the browser opens `http://localhost:5180`, so `getUserMedia` works without HTTPS.
  Vite forwards `/api/*` to `API_TARGET` (repo-root `.env.local`), default `http://127.0.0.1:5181`.
- **MacBook Air**: `sh src/scripts/serve-tailscale.sh` serves the backend on its Tailscale IP only,
  not `0.0.0.0`, because venue Wi-Fi is public. It needs `.env.local` with the `LLM_*` key and `models/`.
  Alternative in use on 4 Dec: the Air runs the backend on 127.0.0.1:5181 and publishes it on the tailnet
  with `tailscale serve --https=8445 http://127.0.0.1:5181`; then `API_TARGET=https://<air>.<tailnet>.ts.net:8445`.
  Teammates in another tailnet need the Air shared with them (admin console → Machines → Share).
- Single-laptop mode still works: leave `API_TARGET` empty and run the backend locally.
- The client picks the iPhone camera automatically when one is connected (`src/client/src/hooks/useCamera.ts`).
  Continuity Camera is rear camera only. For the front camera the iPhone itself opens the panel:
  `tailscale serve --bg --https=443 http://127.0.0.1:5180` on the camera Mac, then
  `https://<mac>.<tailnet>.ts.net` on the iPhone (Tailscale app). Vite allows `.ts.net` hosts.
- Tailscale is a dev convenience only; in production all components run on one on-prem box
  (or a self-hosted Headscale control server). Mention this in the report.

## Repo layout
State on 4 Dec evening (`main` after PR #2):
- `src/client/`: React + Vite + TS robot panel, port 5180, proxies `/api/*` to `API_TARGET`.
  Pages: `/` home, `/check-in` (room + face template), `/verify` (5 s live face check), `/lab`
  (raw frame-to-frame match + Apertus frame description).
- `src/server/`: FastAPI, port 5181.
  - `app/face.py`: YuNet + SFace, cosine threshold 0.363.
  - `app/guests.py`: in-memory guest templates and verify sessions; accepted when ≥ 10 frames in 5 s
    and ≥ 90 % match.
  - `app/apertus.py`: gateway client. `app/config.py`: env + repo-root `.env.local`. `app/main.py`: routes.
- `src/scripts/`: `ask.mjs` (Apertus CLI), `serve-tailscale.sh` (backend on the Tailscale IP).
- `docs/face-match.md`: how face matching works, models, results so far.
- `models/`: ONNX weights, git-ignored, download steps in `docs/face-match.md`.

Not built yet: liveness, decision policy and other factors (key card, passport/MRZ, knowledge questions),
Apertus dialogue and manipulation detector, booking/key mocks, eval scenarios.

## Run
```bash
# backend
cd src/server && uv sync && uv run uvicorn app.main:app --port 5181 --reload
# client
cd src/client && npm install && npm run dev        # http://localhost:5180
```
Python deps via `uv`, Node 20.19+.

## Working style
- Small, demo-able steps; keep `main` runnable. Feature branches + PRs, no force-push to `main`.
- When adding a model or external dependency, add it to the models table in `docs/` and the report.
- Test scenarios (genuine guests, impostors, edge cases) live in `src/eval/`; track false accept,
  false reject, leakage, attack success, escalation rate, latency.
