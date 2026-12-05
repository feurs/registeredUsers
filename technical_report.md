# Guest identity check for a hotel concierge robot

**Team registeredUsers** (Anna Charankova, Artur Paulouski, Denis Leonov, Mykhailo Huk, Yauheni Dashko) · Hack Apertus Basel, challenge partner Helbling · "Apertus Identity Check: Can a robot verify its guest?" · December 2026 · Code: [github.com/feurs/registeredUsers](https://github.com/feurs/registeredUsers) · Demo: `TODO: link to video`

- **What:** a standalone identity check that confirms a hotel guest before the robot reactivates their room card.
- **Three factors:** a signed QR room card, the face with a live head-turn challenge, and the voice saying fresh random digits.
- **Who decides:** local models plus plain code decide every check. **Apertus v1.5** is only the language layer (speech to text, intent, attack flags, answers), and it never decides identity.
- **Data:** no photo, video frame or biometric template leaves the hotel server. Speech clips and text go to the hackathon's Apertus gateway today. In production, Apertus runs on the hotel's own server.

## 1. Flows

- **Reception** registers the guest, records consent (face, voice) and prints an HMAC-signed QR card.
- **Check-in at the robot:** the guest scans the card, does the face check with liveness, then records a voice sample or answers one booking question. The templates are stored only after every check passes.
- **Lost or broken card:** the guest gives the room number, which is only used to look up candidates. Then come the face check with liveness, and the voice check or a booking question. After that, a one-time token reactivates the card. After 3 failed checks the robot calls staff.
- **No check** for public hotel questions. **Card only** for questions about the guest's own stay and for the Wi-Fi password (shown on screen, never spoken).

## 2. Architecture and data flow

- **Backend:** Python 3.12+, FastAPI and Uvicorn, managed with `uv`. OpenCV and ONNX Runtime run every model on CPU.
- **Frontend:** React 19 and TypeScript (Vite). It talks only to Vite, which proxies `/api`, so the Apertus key never reaches the browser.
- **Storage:** MongoDB 8 in Docker, bound to `127.0.0.1` only.
- **Models:** downloaded once (`download_models.sh`), then loaded from disk, so no runtime calls go to a model hub.

![Architecture: browser and hotel server on-premises, Apertus outside in the prototype](docs/images/report-architecture.png)

*Figure 1. Green: local models. Blue: plain code. Orange: the only connection that leaves the hotel in the prototype.*

| # | Path | What travels | Kept |
| --- | --- | --- | --- |
| 1 | browser → server | Camera frames, card image, speech clips that passed the mic gate | In memory, then dropped |
| 2 | server → browser | Step status, robot speech (WAV) | No |
| 3 | server → Apertus (**leaves today**) | Speech clips (only after VAD found speech), the guest's text, and for the stay agent one guest's booking facts (no name) | Not by us. The gateway operator's policy applies |
| 4 | Apertus → server | One label, or ≤ 2 sentences (≤ 180 characters) | Session memory (≤ 120 s) |
| 5 | server ↔ MongoDB | Guest, consent, face and voice templates, mock booking, card key | Until check-out |

![Always local, leaves in the prototype, production fully on-premises](docs/images/report-data-boundary.png)

## 3. Models used

| Model | Version | Role | Licence | Limitations |
| --- | --- | --- | --- | --- |
| **Runtime · local** | | | | |
| YuNet (server) | `face_detection_yunet_2023mar` | Face, landmarks, head-turn angle | Apache-2.0 | Takes the largest face. Angles not tuned on real guests |
| SFace (server) | `face_recognition_sface_2021dec_int8` | 128-d template, match at cosine ≥ 0.363 | Apache-2.0 | OpenCV's threshold, not measured on our data. Look-alikes and bias untested |
| WeSpeaker (server) | `voxceleb_resnet34_LM` | 256-d voice template, match at ≥ 0.45 | CC BY 4.0 | Threshold set on synthetic voices only. Samples need only 1 s of voice, and such short samples are weak |
| Silero VAD (server) | v5.1.2 | Drops non-speech before any Apertus call | MIT | Detects speech, not the speaker |
| MediaPipe (browser) | `face_landmarker` f16 v1, `tasks-vision` 1.2.3 | Lip check: is the face in front the one talking? | Apache-2.0 | Masks, beards, bad light. Not measured on real people |
| Piper (server) | `piper-tts` 1.9, `en_GB-alba`, `de_DE-thorsten` | Robot speech EN / DE | GPL-3.0; CC BY 4.0 / CC0 | Sounds synthetic. No Swiss German |
| **Runtime · Apertus (language layer)** | | | | |
| Apertus 70B (gateway) | `apertus-v1-5-70b` | Default for all agents: listener, router, guard, hotel, stay | Apache-2.0 | Mishears names and single words. Sometimes translates. Invents text on noise. Gateway latency varies |
| Apertus 8B (gateway) | `apertus-v1-5-8b` | Listener fallback after a 6 s 70B timeout | Apache-2.0 | German speech to text only 68–71 % |
| **Development only (synthetic test data, no real guests)** | | | | |
| Claude | Claude Code, e.g. `claude-opus-5-5` | Coding assistant: code, docs, reviews | commercial | Can be wrong. The team reviewed changes and ran the evals |
| Piper | as above | Made the 88 synthetic eval clips | as above | Clean speech overstates accuracy |
| Apertus 8B / 70B | as above | Model comparison in `agents_eval`, `commands_eval` | Apache-2.0 | Small test sets: indicative only |

Not ML: OpenCV QR reader and HMAC-SHA256 card signing. Removed: Apertus "same person %" from two photos. It was unmeasured, and Apertus is not a face matcher.

## 4. Guardrails and context restriction

### Guardrails

- **Code decides, Apertus labels.** Identity = SFace + WeSpeaker + liveness, with thresholds in code. Labels only choose the next line.
- **Safe fallback.** An error or an off-format answer becomes `unclear` / `safe` / `unknown`.
- **Two grant levels.** *Card*: stay questions and Wi-Fi, 120 s. *Verified*: a one-time token to reactivate a card.
- **3 tries** per guest across sessions, then staff.
- **Server-side liveness.** The turn order is random, and turned frames must still match the guest.
- **Voice anti-replay.** 6 fresh random digits (blind guests: 4). All but one heard in order + voice match. The listener never sees the digits.
- **Rules before model.** EN/DE regex rules always block injection and data fishing. The guard model blocks only messages over 5 words, because it flags harmless short ones.
- **Output limits.** ≤ 2 sentences, ≤ 180 characters, facts given only. Security lines are fixed text in code.
- **Input filters.** Mic gate, VAD and lip check before upload. Wrong-script and filler transcripts are dropped.

### Context restriction: one narrow call per agent

| Agent | Gets | Never gets |
| --- | --- | --- |
| listener | One clip + language | Speaker, expected digits |
| router | One message | Any guest data |
| guard | One message | Any guest data |
| hotel | Public facts + one message | Any guest data. Personal questions go to the card check |
| stay | *This card's* booking and room, ≤ 8 own turns | Name, other guests, Wi-Fi, biometrics, phone, country |

- Agents can't pass data to each other.
- Only hotel and stay get the persona (script §0).
- Phone digits and country are the security questions, so the stay agent never sees them.

## 5. Results

### Agents (`agents_eval.py`, held-out cases)

| Model | Router | Guard | Median |
| --- | ---: | ---: | ---: |
| 8B | 19/19 | 23/24 | ~110 ms |
| 70B | 19/19 | 23/24 | ~170–200 ms |

With the rules: 8B missed 1 attack, 70B none. 0 false alarms.

### Spoken commands (88 clips, 70B)

| Measure | Result |
| --- | ---: |
| "check in" recognised | 18 / 22 |
| False check-ins | 0 / 66 |
| Right action, other phrases | 63 / 66 |

### Speech to text (`commands_eval.py`)

| Model | EN | DE | Median / p90 |
| --- | ---: | ---: | ---: |
| 70B | 89–94 % | 87–93 % | 265–315 / 590–830 ms |
| 8B | 83–88 % | 68–71 % | 165–190 / 240–320 ms |

Word accuracy on 88 Piper clips, 5 Dec 2026, at night.

### Where Apertus reaches its limits

- **Not biometric:** it can't tell whether two faces or voices are the same person.
- **Speech to text is good enough for meaning, not for names:** "Basel" became "Boston", "Check in." became "chicken". Sometimes it translates.
- **Labels can be wrong**, which is acceptable only because they never grant anything.

## 6. Known limitations

- **Not measured:** false-accept and false-reject rates on real people. This is the next step.
- **Liveness** stops photos and screens, not a replayed video or a 3D mask. Fix: passive anti-spoofing or a depth/IR camera.
- **QR card** = possession only together with the face check. A photo of the card scans too.
- **Mocks:** bookings and the lock system. All tests use synthetic voices, with no accents or hall noise.

## Appendix: how to run

```bash
# .env.local: LLM_BASE_URL, LLM_API_KEY, LLM_NAME, MONGODB_CONNECTION_URL=mongodb://127.0.0.1:27017
bash src/scripts/download_models.sh && docker compose up -d mongo
cd src/server && uv sync && uv run uvicorn app.main:app --port 5181
cd src/client && npm install && npm run dev     # localhost:5180 · /guests = reception · / = robot
```
