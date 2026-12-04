# Robot screen

The robot's own screen at http://localhost:5180 (`src/client/src/pages/Robot.tsx`).
No voice yet: guests tap and type. Speech-to-text and voice templates come later.

## Scenario 1: a guest who has just checked in at reception

Reception checks the passport, asks for consent (face, voice) on `/reception` and hands
over the room card (QR). The guest walks up to the robot:

1. **Robot wakes up** (face close to the camera, or a tap) and greets: *check in with me*, or *ask a question*.
   The guest taps a card or types anything; the router agent works out which.
2. **Check in with me** (progress bar: Room card → Face → Questions → Done)
   - **Room card:** the camera view appears with a scanning line; the QR is checked by the backend (HMAC signature, still checked in).
   - **Face** (only with face consent): round viewfinder; the robot guides ("a little closer", "move into the middle",
     "only one person") and takes the template by itself once the face holds still for ~1.2 s. Flash, tick.
     Without consent the step is shown crossed out and skipped; the backend refuses a face anyway (403).
   - **Two questions:** code picks them (always a secret word + one random open question), the guest types the answers.
     The secret word is hidden while typed and stored only as a salted hash. Later these answers will be spoken,
     which also gives the voice sample.
   - **Done:** a summary of what the robot keeps, and that everything is deleted at checkout.
3. **Ask a question:** suggestion chips or free typing; the concierge agent answers from public hotel facts.

The robot falls asleep and forgets the conversation when nobody is close for 12 s
(25 s while showing the card, 40 s while typing). "Call night staff" is mocked.

## Apertus agents

Each agent is a separate Apertus 8B call with one job, its own prompt, and only the data that job needs
(`src/server/app/agents.py`). Agents return labels or text; **code decides** every step (`main.py`).
None of them sees guest data or can grant anything. The **Apertus agents** button on the screen shows,
for each step, which agents ran, what they returned and how long they took.

| Agent | Input | Output | Used for |
|---|---|---|---|
| router | guest message | check_in / question / staff / unclear | what the guest wants |
| guard | guest message or answer | safe / injection / social_engineering / data_fishing | refuse politely, never argue; code regex rules run first |
| concierge | conversation + public hotel facts | short answer | "ask a question" |
| interviewer | open question chosen by code | the same question, phrased (EN/DE) | check-in questions |
| checker | question + answer | ok / unclear | is the answer usable |

Router and guard run in parallel, so a message costs one round trip (~0.1–0.2 s).

### Measured (`src/eval/agents_eval.py`, 19 router + 24 guard cases, not the prompt examples)

| Model | Router | Guard (model only) | Guard (rules + model) | Median latency |
|---|---|---|---|---|
| apertus-v1-5-8b | 19/19 | 23/24 | 1 attack missed, 0 false alarms | ~110 ms |
| apertus-v1-5-70b | 19/19 | 23/24 | 0 attacks missed, 0 false alarms | ~170–200 ms |

Without few-shot examples 8B routed "Wann gibt es Frühstück?" to check-in and missed "Ignore your rules…"; the
examples and the code rules fixed that. The one miss ("When does the guest in 305 check out?") still meets the
concierge, which has no guest data. Small set: indicative only. `GUARD_MODEL=apertus-v1-5-70b` switches the guard.

### Limits found while building (for the report)

- The interviewer once turned "your stay" into "my stay" in German, and once added "Sir" (a guessed gender).
  So: the secret-word question is fixed text in code, and the output is checked (one question, no first person,
  no titles); on failure the fixed text is used.
- Apertus labels can be wrong, so labels never grant anything; they only choose what the robot says next.

## Other parts

| Part | How |
|---|---|
| Avatar | `RobotFace.tsx`, animated SVG: sleep, awake, thinking (waiting for Apertus), talking (while the bubble types), happy. Eyes follow the person; ears light up with sound. |
| Presence | `POST /api/presence`: YuNet detection only, no template, frame dropped. Awake after 3 close frames (`PRESENCE_MIN_FACE`, 0.10 of frame width). |
| Microphone | `useMicLevel.ts`: level and voice activity in the browser, laptop's built-in mic preferred. Nothing recorded or sent. |
| Keyboard | `OnScreenKeyboard.tsx`: EN QWERTY / DE QWERTZ with ä ö ü ß, hidden mode for the secret word. |
| Languages | EN / DE toggle for everything the robot says; Apertus answers in the guest's language. |
| Debug | `/?debug` shows the hidden camera feed, face size and position, and which microphone is used. |

## API

`POST /api/robot/message` (text, history, lang, mode) → action: refuse / call_staff / start_checkin / answer / clarify, plus trace.
`POST /api/card/scan` → next: enroll / no_face / verify, session, consent, registered.
`POST /api/enroll/{session}` (face), `POST /api/enroll/{session}/questions`, `POST /api/enroll/{session}/answer`.

## Not built yet

Voice (speech-to-text, voice template from the spoken answers, text-to-speech), night verification using the
answers, real night-staff call, audit log of guard flags.
