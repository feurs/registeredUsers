# Technical report — Guest identity check for a hotel concierge robot, registeredUsers

The PDF version is [registeredUsers_Report.pdf](registeredUsers_Report.pdf).

- **Challenge partner:** Helbling
- **Challenge:** Apertus Identity Check - Can A Robot Verify Its Guest?
- **Event:** On-site Basel
- **Team:** registeredUsers — Anna Charankova, Artur Paulouski, Denis Leonov, Mykhailo Huk, Yauheni Dashko
- **Demo:** `TODO: link to video`
- **Code:** <https://github.com/feurs/registeredUsers>

## 1. Summary

A hotel robot must confirm a guest before it reactivates their room card. We built a standalone identity check with three factors: a signed QR room card, the face with a live head-turn challenge, and the voice saying fresh random digits. Local models and plain code decide every check. Apertus v1.5 is only the language layer (speech to text, intent, attack flags, short answers), and it never decides identity. No photo, video frame or biometric template leaves the hotel server. On held-out cases, the Apertus router and guard got 19/19 and 23/24 right with both 8B and 70B. With the regex rules in front, 70B missed no attack. On 88 spoken commands there were 0 false check-ins.

### Flows

- **Reception** registers the guest, records consent (face, voice) and prints an HMAC-signed QR card.
- **Check-in at the robot:** the guest scans the card, does the face check with liveness, then records a voice sample or answers one booking question. The templates are stored only after every check passes.
- **Lost or broken card:** the guest gives the room number, which is only used to look up candidates. Then come the face check with liveness, and the voice check or a booking question. After that, a one-time token reactivates the card. After 3 failed checks the robot calls staff.
- **Questions:** public hotel questions need no check. Questions about the guest's own stay and the Wi-Fi password need the card only. The password is shown on screen and never spoken.

## 2. Architecture

- **Backend:** Python 3.12+, FastAPI and Uvicorn, managed with uv. OpenCV and ONNX Runtime run every model on CPU.
- **Frontend:** React 19 and TypeScript (Vite). The browser talks only to Vite, which proxies `/api`, so the Apertus key never reaches the browser.
- **Storage:** MongoDB 8 in Docker, bound to 127.0.0.1 only. Without it, guests live in memory.
- **Models:** downloaded once (`src/scripts/download_models.sh`), then loaded from disk. No runtime calls go to a model hub.

```mermaid
flowchart LR
  subgraph Hotel["On-premises · hotel"]
    B["Robot screen (browser)<br/>camera · mic · speaker<br/>MediaPipe lip check · mic gate"]
    S["Hotel server (FastAPI)<br/>YuNet · SFace · WeSpeaker<br/>Silero VAD · Piper TTS · QR + HMAC<br/><b>decision code</b>"]
    M[("MongoDB<br/>guest, consent,<br/>face + voice templates")]
    B -- "1 frames, speech clips" --> S
    S -- "2 status, robot speech" --> B
    S <-- "5" --> M
  end
  A["Apertus v1.5 (70B, 8B fallback)<br/>listener · router · guard · hotel · stay"]
  S -- "3 speech clips, text, one booking" --> A
  A -- "4 one label or ≤ 2 sentences" --> S
```

| # | Path | What travels | Kept |
| --- | --- | --- | --- |
| 1 | browser → server | Camera frames, card image, speech clips that passed the mic gate | In memory, then dropped |
| 2 | server → browser | Step status, robot speech (WAV) | No |
| 3 | server → Apertus | Speech clips (only after VAD found speech), the guest's text, and for the stay agent one guest's booking facts (no name) | Not by us. In the prototype the gateway operator's policy applies |
| 4 | Apertus → server | One label, or ≤ 2 sentences (≤ 180 characters) | Session memory (≤ 120 s) |
| 5 | server ↔ MongoDB | Guest, consent, face and voice templates, mock booking, card key | Until check-out |

Never sent to Apertus: video, photos, face or voice templates, names, the Wi-Fi password, the card key.

### Target architecture (mandatory)

**a) On-premise**, and **b) air-gapped** once Apertus runs locally.

- Face, liveness, lip check, VAD, voice template, card check and TTS always run on the hotel server. No raw image or audio is written to disk.
- In the prototype, speech clips and text go to the hackathon's Apertus gateway (CSCS / Keera). This is the only connection that leaves the hotel. A 4-step mic gate drops noise and bystanders first. The developer page `/lab` can send one frame on request; robot flows never do.
- In production, Apertus (open weights, Apache-2.0) is served on a hotel GPU server, e.g. with vLLM. Only `LLM_BASE_URL` changes. 8B needs one GPU. 70B needs several, but is much better at German speech to text.

**Build time** (internet needed): npm and uv packages, the model files (`download_models.sh`), the MongoDB Docker image.
**Runtime:** no external dependency except the Apertus endpoint, which can be local.

## 3. Use of Apertus and other models

- **Model:** `swiss-ai/Apertus-v1.5-70B` for all agents (`apertus-v1-5-70b`), `swiss-ai/Apertus-v1.5-8B` as the listener fallback.
- **How it is used:** inference, agents (narrow classifiers and answer writers), evaluation.
- **Where it runs:** the hackathon's hosted OpenAI-compatible endpoint. Local weights in production.

Each agent is a separate, narrow call with its own prompt and few-shot examples. Agents can't pass data to each other. An error or an off-format answer becomes a safe default label (`unclear` / `safe` / `unknown`). Prompts are in `src/server/app/agents.py`. The robot's persona is section 0 of `src/server/app/prompts/robot_phrases.md`; only the hotel and stay agents get it.

| Agent | Gets | Never gets |
| --- | --- | --- |
| listener | One clip + language | Speaker, expected digits |
| router | One message | Any guest data |
| guard | One message | Any guest data |
| hotel | Public facts + one message | Any guest data. Personal questions go to the card check |
| stay | This card's booking and room, ≤ 8 own turns | Name, other guests, Wi-Fi, biometrics, phone, country |

Phone digits and country are the security questions, so the stay agent never sees them.

### Guardrails

- **Code decides, Apertus labels.** Identity = SFace + WeSpeaker + liveness, with thresholds in code. Labels only choose the next line.
- **Two grant levels.** Card: stay questions and Wi-Fi, for 120 s. Verified: a one-time token to reactivate a card.
- **3 tries per guest** across sessions, then staff.
- **Server-side liveness.** The turn order is random, and turned frames must still match the guest.
- **Voice anti-replay.** 6 fresh random digits (blind guests: 4). All but one must be heard in order, and the voice must match. The listener never sees the digits.
- **Rules before the model.** EN/DE regex rules always block injection and data fishing. The guard model blocks only messages over 5 words, because it flags harmless short ones.
- **Output limits.** ≤ 2 sentences, ≤ 180 characters, given facts only. Security lines are fixed text in code.
- **Input filters.** Mic gate, VAD and lip check before upload. Wrong-script and filler transcripts are dropped.

### Models used

| Model | Version | Role | Licence | Limitations |
| --- | --- | --- | --- | --- |
| YuNet (server) | face_detection_yunet_2023mar | Face, landmarks, head-turn angle | Apache-2.0 | Takes the largest face. Angles not tuned on real guests |
| SFace (server) | face_recognition_sface_2021dec_int8 | 128-d template, match at cosine ≥ 0.363 | Apache-2.0 | OpenCV's threshold, not measured on our data. Look-alikes and bias untested |
| WeSpeaker (server) | voxceleb_resnet34_LM | 256-d voice template, match at ≥ 0.45 | CC BY 4.0 | Threshold set on synthetic voices only. 1 s samples are weak |
| Silero VAD (server) | v5.1.2 | Drops non-speech before any Apertus call | MIT | Detects speech, not the speaker |
| MediaPipe (browser) | face_landmarker f16 v1, tasks-vision 1.2.3 | Lip check: is the face in front the one talking? | Apache-2.0 | Masks, beards, bad light. Not measured on real people |
| Piper (server) | piper-tts 1.9, en_GB-alba, de_DE-thorsten | Robot speech EN / DE | GPL-3.0; voices CC BY 4.0 / CC0 | Sounds synthetic. No Swiss German |
| Apertus 70B | apertus-v1-5-70b | All agents | Apache-2.0 | Mishears names and single words. Sometimes translates. Invents text on noise |
| Apertus 8B | apertus-v1-5-8b | Listener fallback after a 6 s 70B timeout | Apache-2.0 | German speech to text only 68–71 % |

Not ML: the OpenCV QR reader and HMAC-SHA256 card signing. Removed: an Apertus "same person %" from two photos. It was unmeasured, and Apertus is not a face matcher.

Development only: Claude Code was used as a coding assistant; the team reviewed the changes and ran the evals. Piper made the 88 synthetic eval clips.

## 4. Data

- **Guests:** test guests made up by the team (e.g. "Anna Keller (SPECIMEN)"). Bookings (`booking.py`) and room info (`src/server/app/data/rooms.json`) are mock data written by the team.
- **Eval data:** `src/eval/agent_cases.json` and `command_cases.json`, written by the team and kept separate from the prompt examples. Speech clips are synthesised by Piper. No real voices are in the repository.
- **Real people:** only team members tried the robot. Optional real voice clips for the speech eval go in `src/eval/real_clips/`, which is git-ignored and never committed.
- **Consent:** reception records consent for the face template and the voice template separately. Without face consent, enrolment is refused (403). Only templates are stored, never photos or recordings, and deleting the guest at check-out removes them.
- **Model weights** are downloaded by script and kept out of the repository (`models/`, git-ignored).

## 5. Limitations

- **Not measured:** false-accept and false-reject rates on real people. This is the next step.
- **Liveness** stops photos and screens, not a replayed video or a 3D mask. Fix: passive anti-spoofing or a depth / IR camera.
- **QR card** counts as possession only together with the face check. A photo of the card scans too.
- **Mocks:** bookings and the lock system.
- **Synthetic tests:** all speech tests use Piper voices, with no accents or hall noise. Clean speech overstates accuracy.
- **Apertus speech to text** is good enough for meaning, not for names: "Basel" became "Boston", "Check in." became "chicken". It sometimes translates. Labels can be wrong, which is acceptable only because they never grant anything.
- **Small test sets:** the agent and speech results are indicative only.

## 6. Reproducibility

### Run it

Requirements: Node 20.19+, `uv` (installs Python), Docker (optional), a webcam and microphone. Everything runs on CPU; a laptop is enough.

```bash
cp .env.example .env.local                 # LLM_BASE_URL, LLM_API_KEY, LLM_NAME
bash src/scripts/download_models.sh
docker compose up -d mongo                 # optional
cd src/server && uv sync && uv run uvicorn app.main:app --port 5181
cd src/client && npm install && npm run dev     # localhost:5180 · /guests = reception · / = robot
```

### Get the numbers back

```bash
# Router and guard accuracy + latency per model
cd src/server && uv run python ../eval/agents_eval.py apertus-v1-5-8b apertus-v1-5-70b
# Spoken commands, word accuracy, wrong-language share, latency per model (starts its own backend on :5191)
cd src/server && uv run python ../eval/commands_eval.py apertus-v1-5-8b apertus-v1-5-70b
# Every robot line ≤ 2 sentences
cd src/server && uv run python ../eval/phrases_check.py
```

### Results (5 Dec 2026)

Agents (`agents_eval.py`, held-out cases):

| Model | Router | Guard | Median latency |
| --- | --- | --- | --- |
| 8B | 19/19 | 23/24 | ~110 ms |
| 70B | 19/19 | 23/24 | ~170–200 ms |

With the regex rules, 8B missed 1 attack and 70B none. 0 false alarms.

Spoken commands (88 clips, 70B):

| Measure | Result |
| --- | --- |
| "check in" recognised | 18 / 22 |
| False check-ins | 0 / 66 |
| Right action, other phrases | 63 / 66 |

Speech to text (`commands_eval.py`, word accuracy on 88 Piper clips):

| Model | EN | DE | Median / p90 latency |
| --- | --- | --- | --- |
| 70B | 89–94 % | 87–93 % | 265–315 / 590–830 ms |
| 8B | 83–88 % | 68–71 % | 165–190 / 240–320 ms |

Latency depends on the shared gateway's load; we measured at night. Model outputs are not seeded, so results vary a little between runs.

**Commit:** `TODO: tag of the submitted commit`

## License

Creative Commons Attribution 4.0 (CC-BY-4.0). All HackApertus projects are open-sourced.
